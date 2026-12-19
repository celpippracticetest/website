import "server-only";

import { createClient } from "@deepgram/sdk";
import { logger } from "@/lib/sentry-logger";

/**
 * Speech-to-text for Speaking answers (practice + mock exam).
 *
 * Default provider: OpenRouter's STT endpoint (`/api/v1/audio/transcriptions`) with Deepgram
 * Nova-3, billed on the existing OPENROUTER_API_KEY. While DEEPGRAM_API_KEY is still set, a
 * failed OpenRouter call falls back to Deepgram directly (logged). Set STT_PROVIDER=deepgram to
 * use Deepgram only. OPENROUTER_STT_MODEL overrides the model.
 *
 * Errors carry an ASR_* code in the message (e.g. ASR_PAYMENT_REQUIRED); the speaking routes
 * expose that code to the client, which shows a specific message for it.
 */

export type SpeechTranscription = {
  transcript: string;
  /** Audio length in seconds, when the provider reports it. */
  durationSeconds: number | null;
};

const OPENROUTER_STT_URL = "https://openrouter.ai/api/v1/audio/transcriptions";
const DEFAULT_OPENROUTER_STT_MODEL = "deepgram/nova-3";
// Speaking routes have maxDuration = 60s for transcription + AI scoring; keep STT well inside it.
const OPENROUTER_TIMEOUT_MS = 20_000;
/** Cap on the Deepgram fallback so a slow fallback can't push the route past 60s. */
const DEEPGRAM_FALLBACK_TIMEOUT_MS = 15_000;

export class SpeechToTextError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status?: number,
  ) {
    super(`${code}: ${message}`);
    this.name = "SpeechToTextError";
  }
}

/** Error codes worth retrying (rate limit / upstream or network hiccup). */
export function isRetryableSpeechToTextError(error: Error): boolean {
  return /ECONNRESET|ETIMEDOUT|ASR_RATE_LIMITED|ASR_UPSTREAM_ERROR|ASR_NETWORK_ERROR/i.test(
    error.message,
  );
}

/** Give fetch failures an ASR_* code: timeouts and network errors otherwise surface uncoded. */
function toSpeechToTextError(error: unknown): Error {
  if (error instanceof SpeechToTextError) return error;
  const err = error instanceof Error ? error : new Error(String(error));
  if (err.name === "TimeoutError" || err.name === "AbortError") {
    return new SpeechToTextError("ASR_TIMEOUT", "speech-to-text timed out");
  }
  if (err.name === "TypeError" && /fetch failed/i.test(err.message)) {
    return new SpeechToTextError("ASR_NETWORK_ERROR", err.message);
  }
  return err;
}

function withTimeout<T>(promise: Promise<T>, ms: number, code: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new SpeechToTextError(code, `no response after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Container format of a recording, from its first bytes. Browser MediaRecorder output is
 * saved as "recording.m4a" but is usually WebM/Opus (Chrome, Firefox) or MP4/AAC (Safari),
 * and OpenRouter needs the real format.
 */
export function detectAudioFormat(buffer: Buffer): string {
  if (buffer.length >= 4 && buffer.readUInt32BE(0) === 0x1a45dfa3) return "webm";
  if (buffer.length >= 12 && buffer.toString("ascii", 4, 8) === "ftyp") return "m4a";
  if (buffer.length >= 4 && buffer.toString("ascii", 0, 4) === "OggS") return "ogg";
  if (buffer.length >= 4 && buffer.toString("ascii", 0, 4) === "RIFF") return "wav";
  if (buffer.length >= 4 && buffer.toString("ascii", 0, 4) === "fLaC") return "flac";
  if (
    buffer.length >= 3 &&
    (buffer.toString("ascii", 0, 3) === "ID3" || (buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0))
  ) {
    return "mp3";
  }
  return "webm";
}

function openRouterErrorCode(status: number): string {
  if (status === 402) return "ASR_PAYMENT_REQUIRED";
  if (status === 401 || status === 403) return "ASR_AUTH_ERROR";
  if (status === 429) return "ASR_RATE_LIMITED";
  if (status >= 500) return "ASR_UPSTREAM_ERROR";
  return "ASR_REQUEST_ERROR";
}

async function transcribeWithOpenRouter(buffer: Buffer): Promise<SpeechTranscription> {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) {
    throw new SpeechToTextError("ASR_NOT_CONFIGURED", "OPENROUTER_API_KEY is not set");
  }
  const model = process.env.OPENROUTER_STT_MODEL?.trim() || DEFAULT_OPENROUTER_STT_MODEL;

  const send = (withProviderOptions: boolean) =>
    fetch(OPENROUTER_STT_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://celpippracticetest.com",
        "X-Title": "CELPIP Practice Test",
      },
      body: JSON.stringify({
        model,
        input_audio: { data: buffer.toString("base64"), format: detectAudioFormat(buffer) },
        language: "en",
        // Same output as before: punctuation + formatting (the scorer reads the text).
        ...(withProviderOptions && model.startsWith("deepgram/")
          ? { provider: { options: { deepgram: { smart_format: true } } } }
          : {}),
      }),
      signal: AbortSignal.timeout(OPENROUTER_TIMEOUT_MS),
    });

  type SttBody = { text?: unknown; usage?: { seconds?: unknown }; error?: { message?: unknown } };
  let res: Response;
  let body: SttBody | null;
  try {
    res = await send(true);
    // If the routed provider rejects the pass-through option, retry once without it.
    if (res.status === 400 && model.startsWith("deepgram/")) {
      res = await send(false);
    }
    body = res.ok
      ? ((await res.json()) as SttBody)
      : ((await res.json().catch(() => null)) as SttBody | null);
  } catch (error) {
    // Timeouts (incl. while reading the body), network failures, or an unreadable 200 body.
    const coded = toSpeechToTextError(error);
    if (coded instanceof SpeechToTextError) throw coded;
    throw new SpeechToTextError("ASR_BAD_RESPONSE", coded.message);
  }

  if (!res.ok) {
    const detail = typeof body?.error?.message === "string" ? body.error.message : res.statusText;
    throw new SpeechToTextError(openRouterErrorCode(res.status), `OpenRouter STT ${res.status}: ${detail}`, res.status);
  }
  // A 200 without text must not be scored as an empty answer.
  if (typeof body?.text !== "string") {
    throw new SpeechToTextError("ASR_BAD_RESPONSE", "OpenRouter STT returned no text");
  }

  const seconds = body.usage?.seconds;
  return {
    transcript: body.text.trim(),
    durationSeconds: typeof seconds === "number" && Number.isFinite(seconds) ? seconds : null,
  };
}

async function transcribeWithDeepgram(fileUrl: string): Promise<SpeechTranscription> {
  const deepgram = createClient(process.env.DEEPGRAM_API_KEY ?? "");
  const { result, error } = await deepgram.listen.prerecorded.transcribeUrl(
    { url: fileUrl },
    { smart_format: true, model: "nova-3", language: "en-US" },
  );
  if (error) throw error;
  const duration = result?.metadata?.duration;
  return {
    transcript: result?.results?.channels?.[0]?.alternatives?.[0]?.transcript ?? "",
    durationSeconds: typeof duration === "number" ? duration : null,
  };
}

/**
 * Transcribe a Speaking recording. `buffer` is the raw audio (OpenRouter); `fileUrl` is the
 * uploaded copy (used only when STT_PROVIDER=deepgram).
 */
export async function transcribeSpeech(input: {
  buffer: Buffer;
  fileUrl: string;
}): Promise<SpeechTranscription> {
  if (input.buffer.length === 0) {
    throw new SpeechToTextError("ASR_EMPTY_AUDIO", "the recording is empty");
  }
  if (process.env.STT_PROVIDER?.trim().toLowerCase() === "deepgram") {
    return transcribeWithDeepgram(input.fileUrl);
  }
  try {
    return await transcribeWithOpenRouter(input.buffer);
  } catch (error) {
    // Safety net while the OpenRouter migration settles: if Deepgram is still configured,
    // score this answer through it instead of failing, and log so we can see it happening.
    if (!process.env.DEEPGRAM_API_KEY?.trim()) throw error;
    const err = error instanceof Error ? error : new Error(String(error));
    logger.warn("OpenRouter STT failed; falling back to Deepgram", {
      component: "speech_to_text",
      action: "openrouter_fallback_deepgram",
      metadata: { message: err.message.slice(0, 300) },
    });
    try {
      return await withTimeout(
        transcribeWithDeepgram(input.fileUrl),
        DEEPGRAM_FALLBACK_TIMEOUT_MS,
        "ASR_TIMEOUT",
      );
    } catch (fallbackError) {
      // Report the OpenRouter error (e.g. ASR_PAYMENT_REQUIRED), not the fallback's.
      logger.warn("Deepgram fallback also failed", {
        component: "speech_to_text",
        action: "deepgram_fallback_failed",
        metadata: { message: String(fallbackError).slice(0, 300) },
      });
      throw err;
    }
  }
}
