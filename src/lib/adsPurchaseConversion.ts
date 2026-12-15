import "server-only";

import type Stripe from "stripe";
import { getDb } from "@/lib/appDocumentsClient";

/**
 * Purchase conversions (Google Ads / GTM) fire from the /success page.
 *
 * They used to fire only when no `checkouts` record existed for the session,
 * but the Stripe webhook usually writes that record before the customer is
 * redirected, so most purchases never fired (Google Ads 20 vs Stripe 28).
 * Now each session fires exactly once, tracked in its own collection.
 */
const FIRED = "ads_purchase_conversions";

export type PurchaseConversion = {
  /** Stripe invoice id for subscriptions, else the checkout session id (Ads dedupes on it). */
  transactionId: string;
  /** What the customer actually paid, after discounts (incl. tax), in major units. */
  value: number;
  /** ISO 4217 from Stripe, upper case (INR, CAD, ...). Never assumed. */
  currency: string;
  planName: string | null;
};

export function purchaseConversionFromSession(session: Stripe.Checkout.Session): PurchaseConversion | null {
  const currency = session.currency?.trim().toUpperCase();
  if (!currency || typeof session.amount_total !== "number") return null;
  const invoice = session.invoice;
  const invoiceId = typeof invoice === "string" ? invoice : invoice?.id;
  const item = session.line_items?.data?.[0];
  return {
    transactionId: invoiceId || session.id,
    value: session.amount_total / 100,
    currency,
    planName: item?.description ?? null,
  };
}

/** True the first time it's called for this checkout session (then false forever). */
export async function claimPurchaseConversion(sessionId: string): Promise<boolean> {
  try {
    const db = await getDb();
    const col = db.collection(FIRED);
    if (await col.findOne({ sessionId })) return false;
    await col.insertOne({ sessionId, firedAt: new Date() });
    return true;
  } catch (error) {
    // If the store is down, still fire: Google dedupes on transaction_id.
    console.error("[ads-conversion] could not record firing", error);
    return true;
  }
}
