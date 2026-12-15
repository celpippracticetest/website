"use client";

/**
 * On /success while a delayed payment (UPI) is pending: check every 5 seconds
 * (up to 15 minutes) and reload once Stripe confirms it, so the page shows
 * the paid state and fires the purchase conversion.
 */

import { useEffect } from "react";

const INTERVAL_MS = 5000;
const MAX_MS = 15 * 60 * 1000;

export default function PendingPaymentWatcher({ sessionId }: { sessionId: string }) {
  useEffect(() => {
    const started = Date.now();
    let stopped = false;
    const tick = async () => {
      if (stopped) return;
      try {
        const res = await fetch(`/api/checkout/status?session_id=${encodeURIComponent(sessionId)}`, {
          cache: "no-store",
        });
        const data = (await res.json().catch(() => ({}))) as { paid?: boolean };
        if (data.paid) {
          window.location.reload();
          return;
        }
      } catch {
        // network blip: try again next tick
      }
      if (Date.now() - started < MAX_MS) timer = window.setTimeout(tick, INTERVAL_MS);
    };
    let timer = window.setTimeout(tick, INTERVAL_MS);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [sessionId]);

  return null;
}
