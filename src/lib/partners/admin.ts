import "server-only";

/** Partner Program v1: dashboard numbers, payouts and partner management. */

import { appUserAdmin } from "@/lib/auth/server-auth";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { readLegacyImportedExternalUserId } from "@/lib/auth/supabase-user-plan";
import {
  normalizePartnerCode,
  PAYOUT_HOLD_MS,
  PAYOUT_MIN_CAD_CENTS,
} from "@/lib/partners/constants";
import { createPartnerPromotionCode, setPartnerPromotionActive } from "@/lib/partners/stripeSetup";
import {
  collections,
  findPartnerByCode,
  findPartnerById,
  findPartnerByUserId,
  listCommissions,
  listPartners,
  listPayouts,
  newId,
  type Partner,
  type PartnerCommission,
  type PartnerPayout,
  type PayoutMethod,
} from "@/lib/partners/store";

const ACTIVE_SUB_STATUSES = new Set(["active", "trialing", "past_due"]);

export type DashboardPayment = {
  id: string;
  date: string;
  plan: string;
  paymentLabel: string;
  paidCad: number;
  shareCad: number;
  refunded: boolean;
};

export type PartnerDashboard = {
  partner: Pick<Partner, "name" | "code" | "payoutMethod">;
  owedCad: number;
  paidSoFarCad: number;
  payoutCount: number;
  signups: number;
  payingCustomers: number;
  activeSubscribers: number;
  recentPayments: DashboardPayment[];
  payouts: { id: string; paidAt: string; method: PayoutMethod; amountCad: number }[];
};

export async function owedCad(partnerId: string): Promise<number> {
  const rows = await listCommissions({ partnerId });
  return rows.filter((r) => !r.payoutId).reduce((s, r) => s + r.commissionCad, 0);
}

export async function partnerDashboard(partner: Partner): Promise<PartnerDashboard> {
  const { referrals } = await collections();
  const [rows, payouts, refDocs] = await Promise.all([
    listCommissions({ partnerId: partner.id }),
    listPayouts(partner.id),
    referrals.find({ partnerId: partner.id }).toArray(),
  ]);
  const refs = refDocs as unknown as { subscriptionStatus?: string | null }[];
  const refundedCharges = new Set(
    rows.filter((r) => r.type === "reversal" && r.stripeChargeId).map((r) => r.stripeChargeId),
  );
  const earnings = rows
    .filter((r) => r.type === "earning" && !r.eventKey.startsWith("dispute-won:"))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  return {
    partner: { name: partner.name, code: partner.code, payoutMethod: partner.payoutMethod },
    owedCad: rows.filter((r) => !r.payoutId).reduce((s, r) => s + r.commissionCad, 0),
    paidSoFarCad: payouts.reduce((s, p) => s + p.amountCad, 0),
    payoutCount: payouts.length,
    signups: refs.length,
    payingCustomers: new Set(earnings.map((r) => r.userId)).size,
    activeSubscribers: refs.filter((r) => ACTIVE_SUB_STATUSES.has(r.subscriptionStatus ?? "")).length,
    recentPayments: earnings.slice(0, 20).map((r) => ({
      id: r.id,
      date: new Date(r.createdAt).toISOString(),
      plan: r.plan,
      paymentLabel: r.paymentNumber === 1 ? "First (50% off)" : `Renewal ${r.paymentNumber - 1}`,
      paidCad: r.paidCad,
      shareCad: r.commissionCad,
      refunded: Boolean(r.stripeChargeId && refundedCharges.has(r.stripeChargeId)),
    })),
    payouts: payouts.map((p) => ({
      id: p.id,
      paidAt: new Date(p.paidAt).toISOString(),
      method: p.method,
      amountCad: p.amountCad,
    })),
  };
}

// ------------------------------------------------------------------ payouts

export type PayoutDue = {
  partner: Partner;
  amountCad: number;
  commissionIds: string[];
};

/** One row per partner: unpaid rows older than 2 days, reversals netted; under C$25 hidden. */
export async function payoutsDue(): Promise<PayoutDue[]> {
  const partners = await listPartners();
  const cutoff = Date.now() - PAYOUT_HOLD_MS;
  const due: PayoutDue[] = [];
  for (const partner of partners) {
    const rows = (await listCommissions({ partnerId: partner.id })).filter(
      (r) => !r.payoutId && new Date(r.createdAt).getTime() < cutoff,
    );
    const amountCad = rows.reduce((s, r) => s + r.commissionCad, 0);
    if (amountCad >= PAYOUT_MIN_CAD_CENTS) {
      due.push({ partner, amountCad, commissionIds: rows.map((r) => r.id) });
    }
  }
  return due;
}

export async function markPartnerPaid(input: { partnerId: string; reference: string }): Promise<PartnerPayout> {
  const due = (await payoutsDue()).find((d) => d.partner.id === input.partnerId);
  if (!due) throw new Error("Nothing is due for this partner.");
  const { payouts, commissions } = await collections();
  const payout: PartnerPayout = {
    id: newId(),
    partnerId: due.partner.id,
    amountCad: due.amountCad,
    method: due.partner.payoutMethod,
    reference: input.reference.trim(),
    paidAt: new Date(),
  };
  await payouts.insertOne(payout);
  for (const id of due.commissionIds) {
    await commissions.updateOne({ id, payoutId: null }, { $set: { payoutId: payout.id } });
  }
  return payout;
}

// ------------------------------------------------------------------ partners

/** CPT account by email (must already exist). Returns its stable user id. */
async function userIdByEmail(email: string): Promise<string | null> {
  const admin = getSupabaseAdmin();
  if (!admin) throw new Error("Supabase admin is not configured.");
  const target = email.trim().toLowerCase();
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const hit = data.users.find((u) => u.email?.toLowerCase() === target);
    // Same stable id the site uses everywhere (legacy Clerk id, else Supabase id).
    if (hit) return readLegacyImportedExternalUserId(hit) ?? hit.id;
    if (data.users.length < 1000) break;
  }
  return null;
}

export async function createPartner(input: {
  email: string;
  name: string;
  code: string;
  payoutMethod: PayoutMethod;
  payoutEmail: string;
}): Promise<Partner> {
  const code = normalizePartnerCode(input.code);
  if (!code) throw new Error("Code: letters and digits only (2–32), and it can't start with REF-.");
  if (await findPartnerByCode(code)) throw new Error(`Code ${code} is already used by another partner.`);
  const userId = await userIdByEmail(input.email);
  if (!userId) throw new Error("No CPT account with that email. The partner must sign up first.");
  if (await findPartnerByUserId(userId)) throw new Error("That account is already a partner.");
  if (!input.name.trim()) throw new Error("Display name is required.");
  if (!input.payoutEmail.includes("@")) throw new Error("Payout email is required.");

  const partner: Partner = {
    id: newId(),
    userId,
    name: input.name.trim(),
    code,
    stripePromotionCodeId: "",
    payoutMethod: input.payoutMethod === "international" ? "international" : "etransfer",
    payoutEmail: input.payoutEmail.trim(),
    status: "active",
    createdAt: new Date(),
  };
  const { partners } = await collections();
  await partners.insertOne(partner);
  try {
    const promo = await createPartnerPromotionCode({ code, partnerId: partner.id });
    partner.stripePromotionCodeId = promo.id;
    await partners.updateOne({ id: partner.id }, { $set: { stripePromotionCodeId: promo.id } });
  } catch (error) {
    await partners.deleteOne({ id: partner.id });
    throw new Error(`Stripe: ${(error as Error).message}`);
  }
  return partner;
}

export async function updatePartner(
  id: string,
  patch: { name?: string; payoutMethod?: PayoutMethod; payoutEmail?: string; status?: "active" | "paused" },
): Promise<Partner> {
  const partner = await findPartnerById(id);
  if (!partner) throw new Error("Partner not found.");
  const set: Partial<Partner> = {};
  if (typeof patch.name === "string" && patch.name.trim()) set.name = patch.name.trim();
  if (patch.payoutMethod === "etransfer" || patch.payoutMethod === "international") {
    set.payoutMethod = patch.payoutMethod;
  }
  if (typeof patch.payoutEmail === "string" && patch.payoutEmail.includes("@")) {
    set.payoutEmail = patch.payoutEmail.trim();
  }
  if ((patch.status === "active" || patch.status === "paused") && patch.status !== partner.status) {
    if (partner.stripePromotionCodeId) {
      await setPartnerPromotionActive(partner.stripePromotionCodeId, patch.status === "active");
    }
    set.status = patch.status;
  }
  const { partners } = await collections();
  if (Object.keys(set).length) await partners.updateOne({ id }, { $set: set });
  return { ...partner, ...set };
}

/** Admin list: partner + owed + account email for display. */
export async function adminPartnerRows() {
  const partners = await listPartners();
  const authAdmin = await appUserAdmin();
  return Promise.all(
    partners.map(async (p) => {
      let accountEmail = "";
      try {
        accountEmail = (await authAdmin.users.getUser(p.userId)).emailAddresses?.[0]?.emailAddress ?? "";
      } catch {
        accountEmail = "";
      }
      return { ...p, accountEmail, owedCad: await owedCad(p.id) };
    }),
  );
}

export type { PartnerCommission };
