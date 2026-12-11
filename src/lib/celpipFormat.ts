/**
 * Official CELPIP-General task format. Single source of truth for AI prompts (tutor chat,
 * Ask Beavo, Words tips) so models stop inventing task numbers, names or timings.
 * Speaking timings match SpeakingExamView / SpeakingPracticeView.
 */
export const CELPIP_SPEAKING_TASKS = [
  { task: 1, name: "Giving Advice", prepSeconds: 30, speakSeconds: 90 },
  { task: 2, name: "Talking about a Personal Experience", prepSeconds: 30, speakSeconds: 60 },
  { task: 3, name: "Describing a Scene", prepSeconds: 30, speakSeconds: 60 },
  { task: 4, name: "Making Predictions", prepSeconds: 30, speakSeconds: 60 },
  { task: 5, name: "Comparing and Persuading", prepSeconds: 60, speakSeconds: 60 },
  { task: 6, name: "Dealing with a Difficult Situation", prepSeconds: 60, speakSeconds: 60 },
  { task: 7, name: "Expressing Opinions", prepSeconds: 30, speakSeconds: 90 },
  { task: 8, name: "Describing an Unusual Situation", prepSeconds: 30, speakSeconds: 60 },
] as const;

export const CELPIP_WRITING_TASKS = [
  { task: 1, name: "Writing an Email", minutes: 27 },
  { task: 2, name: "Responding to Survey Questions", minutes: 26 },
] as const;

/** Prompt block to append to any system prompt that may mention CELPIP tasks. */
export const CELPIP_FORMAT_REFERENCE = `OFFICIAL CELPIP-GENERAL TASK FORMAT (AUTHORITATIVE — USE EXACTLY)
Speaking has exactly 8 tasks (plus an unscored practice task):
${CELPIP_SPEAKING_TASKS.map(
  (t) => `- Speaking Task ${t.task}: ${t.name} — ${t.prepSeconds}s preparation, ${t.speakSeconds}s speaking`,
).join("\n")}
Writing has exactly 2 tasks:
${CELPIP_WRITING_TASKS.map((t) => `- Writing Task ${t.task}: ${t.name} — ${t.minutes} minutes`).join("\n")}
Rules:
- Only refer to Speaking Tasks 1–8 and Writing Tasks 1–2, with exactly the names and timings above.
- Never invent task numbers (there is no Writing Task 3+ and no Speaking Task 9+), never swap names between tasks, and never guess timings.
- If you are unsure which task fits, name the skill (e.g. "in Speaking") instead of a task number.`;

const WRITING_TASK_REF = /\bwriting\s+task\s*#?\s*(\d+)/gi;
const SPEAKING_TASK_REF = /\bspeaking\s+task\s*#?\s*(\d+)/gi;

/** True when text names a task that does not exist (e.g. "Writing Task 6", "Speaking Task 9"). */
export function mentionsInvalidCelpipTask(text: string | null | undefined): boolean {
  if (!text) return false;
  for (const m of text.matchAll(WRITING_TASK_REF)) {
    const n = Number(m[1]);
    if (n < 1 || n > CELPIP_WRITING_TASKS.length) return true;
  }
  for (const m of text.matchAll(SPEAKING_TASK_REF)) {
    const n = Number(m[1]);
    if (n < 1 || n > CELPIP_SPEAKING_TASKS.length) return true;
  }
  return false;
}
