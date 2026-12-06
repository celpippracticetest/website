/**
 * CPT Partner Program v1 (handoff "CPT Partner Program", Dec 5 2026).
 * Invite-only partners share a code (e.g. AMAN50): their followers get 50% off
 * the first payment, the partner earns 50% of every payment (after Stripe fees,
 * before tax). Separate from the user referral program (codes "REF-XXXXXX").
 *
 * Client-safe: no server imports.
 */

export const PARTNER_DISCOUNT_PERCENT = 50;
export const PARTNER_COMMISSION_SHARE = 0.5;

/** First-party cookie holding the last partner link's code (30 days). */
export const PARTNER_REF_COOKIE = "cpt_ref";
export const PARTNER_REF_COOKIE_MAX_AGE = 60 * 60 * 24 * 30;

/** Payouts: hold 2 days (48h money-back window), skip balances under C$25. */
export const PAYOUT_HOLD_MS = 2 * 24 * 60 * 60 * 1000;
export const PAYOUT_MIN_CAD_CENTS = 2500;

/** User referral codes ("REF-AB12CD") belong to the other program. */
export function isUserReferralCode(code: string | null | undefined): boolean {
  return /^REF-[A-Z0-9]{6}$/i.test(code?.trim() ?? "");
}

/** Partner codes: letters and digits only, stored upper case. */
export function normalizePartnerCode(code: string | null | undefined): string | null {
  const c = code?.trim().toUpperCase() ?? "";
  if (!/^[A-Z0-9]{2,32}$/.test(c)) return null;
  if (isUserReferralCode(c)) return null;
  return c;
}

export function formatCad(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  return `${sign}C$${(Math.abs(cents) / 100).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * The partner's share of one payment, in CAD cents.
 * Spec: 50% of (paid − Stripe fee − tax). Its worked examples (C$49.99 − C$1.75
 * fee → C$24.12; C$25.00 − C$1.03 fee → C$11.99) require rounding half up.
 */
export function partnerCommissionCents(paidCad: number, feeCad: number, taxCad: number): number {
  const base = paidCad - feeCad - taxCad;
  if (base <= 0) return 0;
  return Math.round(base * PARTNER_COMMISSION_SHARE);
}
