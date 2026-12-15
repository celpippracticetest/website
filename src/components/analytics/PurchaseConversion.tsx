"use client";

/**
 * Fires the Google Ads purchase conversion on /success, once per payment (the
 * server decides when to render this), with value (paid after discounts),
 * currency (from Stripe) and transaction_id (invoice id).
 * GA4 `purchase` is NOT sent here: the Stripe webhook already sends it
 * server-side (also for UPI / closed tabs); sending both would double-count.
 */

import { useEffect, useRef } from "react";

type Props = {
  transactionId: string;
  value: number;
  currency: string;
  planName: string | null;
  email?: string | null;
};

const LEGACY_ADS_ID = "AW-16871603801";
const LEGACY_ADS_SEND_TO = "AW-17024504219/OTSDCOvziL4aEJuj9bU_";

export default function PurchaseConversion({ transactionId, value, currency, email }: Props) {
  const fired = useRef(false);

  useEffect(() => {
    if (fired.current) return;
    fired.current = true;

    // Direct Google Ads conversion (the account the site has used for purchases).
    try {
      const w = window as unknown as { dataLayer?: unknown[]; gtag?: (...args: unknown[]) => void };
      w.dataLayer = w.dataLayer || [];
      const gtag =
        w.gtag ||
        function gtag(...args: unknown[]) {
          // gtag.js expects the arguments object itself
          // eslint-disable-next-line prefer-rest-params
          w.dataLayer!.push(arguments);
          void args;
        };
      w.gtag = gtag;
      if (!document.querySelector(`script[src*="gtag/js?id=${LEGACY_ADS_ID}"]`)) {
        const s = document.createElement("script");
        s.async = true;
        s.src = `https://www.googletagmanager.com/gtag/js?id=${LEGACY_ADS_ID}`;
        document.head.appendChild(s);
        gtag("js", new Date());
        gtag("config", LEGACY_ADS_ID);
      }
      if (email) gtag("set", "user_data", { email: email.trim().toLowerCase() });
      gtag("event", "conversion", {
        send_to: LEGACY_ADS_SEND_TO,
        transaction_id: transactionId,
        value,
        currency,
      });
    } catch (error) {
      console.error("[purchase-conversion] gtag conversion failed", error);
    }
  }, [transactionId, value, currency, email]);

  return null;
}
