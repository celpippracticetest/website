import "server-only";

/**
 * Partner Program v1 data. New collections, separate from the removed v0
 * program's `partners` / `partnerCommissions` (different schema), so old
 * documents are never read or changed. Money is CAD cents (integers).
 */

import { randomUUID } from "crypto";
import { getDb } from "@/lib/appDocumentsClient";

export const PARTNERS = "cptPartners";
export const PARTNER_REFERRALS = "cptPartnerReferrals";
export const PARTNER_COMMISSIONS = "cptPartnerCommissions";
export const PARTNER_PAYOUTS = "cptPartnerPayouts";

export type PayoutMethod = "etransfer" | "international";

export type Partner = {
  id: string;
  userId: string;
  /** Shown in the follower banner, e.g. "Aman K." */
  name: string;
  /** Upper case, e.g. AMAN50 */
  code: string;
  stripePromotionCodeId: string;
  payoutMethod: PayoutMethod;
  payoutEmail: string;
  status: "active" | "paused";
  createdAt: Date;
};

/** The spec's users.referred_by_partner_id / referred_at / referred_subscription_id. */
export type PartnerReferral = {
  userId: string;
  partnerId: string;
  referredAt: Date;
  source: "link" | "code";
  /** Set on the first payment; after that the referral never changes. */
  firstPaidAt?: Date | null;
  referredSubscriptionId?: string | null;
  subscriptionStatus?: string | null;
};

export type PartnerCommission = {
  id: string;
  partnerId: string;
  userId: string;
  /** Unique for earnings from invoices (makes webhook retries safe). */
  stripeInvoiceId: string | null;
  stripeChargeId: string | null;
  /** Dedupe key for refunds / disputes, e.g. "refund:ch_123:4000". */
  eventKey: string;
  plan: string;
  paymentNumber: number;
  paidCad: number;
  feeCad: number;
  taxCad: number;
  commissionCad: number;
  type: "earning" | "reversal";
  payoutId: string | null;
  createdAt: Date;
};

export type PartnerPayout = {
  id: string;
  partnerId: string;
  amountCad: number;
  method: PayoutMethod;
  reference: string;
  paidAt: Date;
};

export function newId(): string {
  return randomUUID();
}

export async function collections() {
  const db = await getDb();
  return {
    partners: db.collection(PARTNERS),
    referrals: db.collection(PARTNER_REFERRALS),
    commissions: db.collection(PARTNER_COMMISSIONS),
    payouts: db.collection(PARTNER_PAYOUTS),
  };
}

function strip<T>(doc: unknown): T | null {
  if (!doc) return null;
  const { _id, ...rest } = doc as Record<string, unknown>;
  void _id;
  return rest as T;
}

export async function findPartnerByCode(code: string): Promise<Partner | null> {
  const { partners } = await collections();
  return strip<Partner>(await partners.findOne({ code: code.toUpperCase() }));
}

export async function findActivePartnerByCode(code: string | null): Promise<Partner | null> {
  if (!code) return null;
  const partner = await findPartnerByCode(code);
  return partner?.status === "active" ? partner : null;
}

export async function findPartnerById(id: string): Promise<Partner | null> {
  const { partners } = await collections();
  return strip<Partner>(await partners.findOne({ id }));
}

export async function findPartnerByUserId(userId: string): Promise<Partner | null> {
  const { partners } = await collections();
  return strip<Partner>(await partners.findOne({ userId }));
}

export async function listPartners(): Promise<Partner[]> {
  const { partners } = await collections();
  const docs = await partners.find({}).toArray();
  return docs
    .map((d) => strip<Partner>(d)!)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export async function findReferral(userId: string): Promise<PartnerReferral | null> {
  const { referrals } = await collections();
  return strip<PartnerReferral>(await referrals.findOne({ userId }));
}

export async function listCommissions(filter: Record<string, unknown>): Promise<PartnerCommission[]> {
  const { commissions } = await collections();
  const docs = await commissions.find(filter).toArray();
  return docs.map((d) => strip<PartnerCommission>(d)!);
}

export async function listPayouts(partnerId: string): Promise<PartnerPayout[]> {
  const { payouts } = await collections();
  const docs = await payouts.find({ partnerId }).toArray();
  return docs
    .map((d) => strip<PartnerPayout>(d)!)
    .sort((a, b) => new Date(b.paidAt).getTime() - new Date(a.paidAt).getTime());
}
