import "server-only";

/**
 * Partner Program v1: Stripe webhook side. Called for every event from
 * /api/stripe/webhook; never throws (errors are logged), so it can't break
 * the existing handlers.
 */

import type Stripe from "stripe";
import { stripe } from "@/lib/stripe";
import { partnerCommissionCents } from "@/lib/partners/constants";
import { attributeUserToPartner } from "@/lib/partners/attribution";
import { partnerIdFromPromotionCode } from "@/lib/partners/stripeSetup";
import {
  collections,
  findPartnerById,
  findReferral,
  listCommissions,
  newId,
  type PartnerCommission,
} from "@/lib/partners/store";

type AnyRecord = Record<string, any>;

export async function handlePartnerProgramEvent(event: Stripe.Event): Promise<void> {
  try {
    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded":
        await onCheckoutCompleted(event.data.object as Stripe.Checkout.Session);
        break;
      case "invoice.paid":
      case "invoice.payment_succeeded":
        await onInvoicePaid(event.data.object as Stripe.Invoice);
        break;
      case "charge.refunded":
        await onChargeRefunded(event.data.object as Stripe.Charge);
        break;
      case "charge.dispute.created":
        await onDisputeCreated(event.data.object as Stripe.Dispute);
        break;
      case "charge.dispute.closed":
        await onDisputeClosed(event.data.object as Stripe.Dispute);
        break;
      case "customer.subscription.updated":
      case "customer.subscription.deleted":
        await onSubscriptionChanged(event.data.object as Stripe.Subscription);
        break;
      default:
        break;
    }
  } catch (error) {
    console.error("[partner-program] webhook handling failed", event.type, event.id, error);
  }
}

// ---------------------------------------------------------------- attribution

/** Typed code: the promotion code Stripe applied decides the partner (unless locked). */
async function onCheckoutCompleted(session: Stripe.Checkout.Session) {
  const userId = session.metadata?.user_id;
  if (!userId || session.payment_status === "unpaid") return;
  const promotionId = await promotionCodeFromSession(session.id);
  const partnerId = (await partnerIdFromPromotionCode(promotionId)) ?? session.metadata?.partner_id ?? null;
  if (!partnerId) return;
  const partner = await findPartnerById(partnerId);
  if (!partner) return;
  await attributeUserToPartner({ userId, partner, source: "code", force: true });
}

async function promotionCodeFromSession(sessionId: string): Promise<string | null> {
  try {
    const s = (await stripe.checkout.sessions.retrieve(sessionId, {
      expand: ["total_details.breakdown"],
    })) as AnyRecord;
    for (const d of s.total_details?.breakdown?.discounts ?? []) {
      const promo = d?.discount?.promotion_code;
      if (promo) return typeof promo === "string" ? promo : promo.id;
    }
    for (const d of s.discounts ?? []) {
      if (d?.promotion_code) return typeof d.promotion_code === "string" ? d.promotion_code : d.promotion_code.id;
    }
  } catch (error) {
    console.error("[partner-program] could not read checkout discounts", error);
  }
  return null;
}

// ---------------------------------------------------------------- commissions

function invoiceSubscriptionId(inv: AnyRecord): string | null {
  const sub = inv.subscription ?? inv.parent?.subscription_details?.subscription ?? null;
  return typeof sub === "string" ? sub : sub?.id ?? null;
}

async function invoiceUserId(inv: AnyRecord, subscriptionId: string | null): Promise<string | null> {
  const fromInvoice =
    inv.parent?.subscription_details?.metadata?.user_id ??
    inv.subscription_details?.metadata?.user_id ??
    inv.metadata?.user_id;
  if (typeof fromInvoice === "string" && fromInvoice) return fromInvoice;
  if (!subscriptionId) return null;
  try {
    const sub = await stripe.subscriptions.retrieve(subscriptionId);
    return sub.metadata?.user_id || null;
  } catch {
    return null;
  }
}

/** The paid charge behind an invoice, with its balance transaction (old and new API shapes). */
async function invoiceCharge(inv: AnyRecord): Promise<Stripe.Charge | null> {
  const expand = ["balance_transaction"];
  if (typeof inv.charge === "string") return stripe.charges.retrieve(inv.charge, { expand });
  try {
    const payments = await (stripe as AnyRecord).invoicePayments.list({ invoice: inv.id, limit: 10 });
    for (const p of payments.data ?? []) {
      if (p.status && p.status !== "paid") continue;
      const charge = p.payment?.charge;
      if (charge) return stripe.charges.retrieve(typeof charge === "string" ? charge : charge.id, { expand });
      const pi = p.payment?.payment_intent;
      if (pi) {
        const intent = await stripe.paymentIntents.retrieve(typeof pi === "string" ? pi : pi.id);
        const latest = intent.latest_charge;
        if (latest) return stripe.charges.retrieve(typeof latest === "string" ? latest : latest.id, { expand });
      }
    }
  } catch (error) {
    console.error("[partner-program] could not list invoice payments", error);
  }
  if (inv.payment_intent) {
    const intent = await stripe.paymentIntents.retrieve(
      typeof inv.payment_intent === "string" ? inv.payment_intent : inv.payment_intent.id,
    );
    const latest = intent.latest_charge;
    if (latest) return stripe.charges.retrieve(typeof latest === "string" ? latest : latest.id, { expand });
  }
  return null;
}

function invoiceTax(inv: AnyRecord): number {
  if (typeof inv.tax === "number") return inv.tax;
  const taxes = inv.total_taxes ?? inv.total_tax_amounts ?? [];
  return taxes.reduce((sum: number, t: AnyRecord) => sum + (Number(t?.amount) || 0), 0);
}

function invoicePlan(inv: AnyRecord): string {
  const line = inv.lines?.data?.[0] ?? {};
  const recurring = line.price?.recurring ?? line.pricing?.price_details?.recurring ?? line.plan ?? null;
  const interval = recurring?.interval;
  const count = Number(recurring?.interval_count ?? 1);
  if (interval === "week") return "weekly";
  if (interval === "month" && count >= 3) return "quarterly";
  if (interval === "month") return "monthly";
  return line.description || "plan";
}

/** Partner from the invoice's own discount (webhook order: invoice before checkout). */
async function partnerIdFromInvoiceDiscount(inv: AnyRecord): Promise<string | null> {
  try {
    const full = (await stripe.invoices.retrieve(inv.id, { expand: ["discounts"] })) as AnyRecord;
    for (const d of full.discounts ?? []) {
      const promo = typeof d === "string" ? null : d?.promotion_code ?? d?.source?.promotion_code;
      const id = await partnerIdFromPromotionCode(promo);
      if (id) return id;
    }
  } catch {
    return null;
  }
  return null;
}

async function onInvoicePaid(invoice: Stripe.Invoice) {
  const inv = invoice as AnyRecord;
  if (!inv.id || !(Number(inv.amount_paid) > 0)) return;

  const { commissions, referrals } = await collections();
  if (await commissions.findOne({ stripeInvoiceId: inv.id })) return; // retry / both events

  const subscriptionId = invoiceSubscriptionId(inv);
  const userId = await invoiceUserId(inv, subscriptionId);
  if (!userId) return;

  let referral = await findReferral(userId);
  if (!referral) {
    const partnerId = await partnerIdFromInvoiceDiscount(inv);
    const partner = partnerId ? await findPartnerById(partnerId) : null;
    if (!partner) return;
    referral = await attributeUserToPartner({ userId, partner, source: "code", force: true });
    if (!referral) return;
  }

  // Only the follower's first subscription earns.
  if (referral.referredSubscriptionId && subscriptionId && referral.referredSubscriptionId !== subscriptionId) {
    return;
  }

  const charge = await invoiceCharge(inv);
  const bt = charge?.balance_transaction as Stripe.BalanceTransaction | string | null | undefined;
  if (!charge || !bt || typeof bt === "string") {
    console.error("[partner-program] no balance transaction for invoice", inv.id);
    return;
  }
  const paidCad = bt.amount;
  const feeCad = bt.fee;
  const taxCad = charge.amount > 0 ? Math.round((invoiceTax(inv) * bt.amount) / charge.amount) : 0;
  const earlier = (await listCommissions({ userId, type: "earning" })).length;

  const row: PartnerCommission = {
    id: newId(),
    partnerId: referral.partnerId,
    userId,
    stripeInvoiceId: inv.id,
    stripeChargeId: charge.id,
    eventKey: `invoice:${inv.id}`,
    plan: invoicePlan(inv),
    paymentNumber: earlier + 1,
    paidCad,
    feeCad,
    taxCad,
    commissionCad: partnerCommissionCents(paidCad, feeCad, taxCad),
    type: "earning",
    payoutId: null,
    createdAt: new Date(),
  };
  await commissions.insertOne(row);

  if (!referral.firstPaidAt) {
    await referrals.updateOne(
      { userId },
      {
        $set: {
          firstPaidAt: new Date(),
          referredSubscriptionId: subscriptionId,
          subscriptionStatus: "active",
        },
      },
    );
  }
}

async function earningsForCharge(chargeId: string) {
  const rows = await listCommissions({ stripeChargeId: chargeId });
  const earnings = rows.filter((r) => r.type === "earning" && !r.eventKey.startsWith("dispute-won:"));
  const reversed = rows.filter((r) => r.type === "reversal").reduce((s, r) => s + -r.commissionCad, 0);
  return { rows, earning: earnings[0] ?? null, reversed };
}

async function insertReversal(base: PartnerCommission, amount: number, eventKey: string, paidCad = 0) {
  if (amount <= 0) return;
  const { commissions } = await collections();
  if (await commissions.findOne({ eventKey })) return;
  await commissions.insertOne({
    ...base,
    id: newId(),
    stripeInvoiceId: null,
    eventKey,
    paidCad: -paidCad,
    feeCad: 0,
    taxCad: 0,
    commissionCad: -amount,
    type: "reversal",
    payoutId: null,
    createdAt: new Date(),
  } satisfies PartnerCommission);
}

/** Proportional reversal for the newly refunded part (amount_refunded is a running total). */
async function onChargeRefunded(charge: Stripe.Charge) {
  const { earning, reversed } = await earningsForCharge(charge.id);
  if (!earning || charge.amount <= 0) return;
  const target = Math.round((earning.commissionCad * charge.amount_refunded) / charge.amount);
  await insertReversal(
    earning,
    Math.min(target, earning.commissionCad) - reversed,
    `refund:${charge.id}:${charge.amount_refunded}`,
    charge.amount_refunded,
  );
}

async function onDisputeCreated(dispute: Stripe.Dispute) {
  const chargeId = typeof dispute.charge === "string" ? dispute.charge : dispute.charge?.id;
  if (!chargeId) return;
  const { earning, reversed } = await earningsForCharge(chargeId);
  if (!earning) return;
  await insertReversal(earning, earning.commissionCad - reversed, `dispute:${dispute.id}`, dispute.amount);
}

/** A won dispute gives back what the dispute took. */
async function onDisputeClosed(dispute: Stripe.Dispute) {
  if (dispute.status !== "won") return;
  const { commissions } = await collections();
  const found = (await commissions.findOne({ eventKey: `dispute:${dispute.id}` })) as
    | (PartnerCommission & { _id?: unknown })
    | null;
  const key = `dispute-won:${dispute.id}`;
  if (!found || (await commissions.findOne({ eventKey: key }))) return;
  const { _id, ...taken } = found;
  void _id;
  await commissions.insertOne({
    ...taken,
    id: newId(),
    eventKey: key,
    paidCad: -taken.paidCad,
    commissionCad: -taken.commissionCad,
    type: "earning",
    payoutId: null,
    createdAt: new Date(),
  } satisfies PartnerCommission);
}

async function onSubscriptionChanged(sub: Stripe.Subscription) {
  const userId = sub.metadata?.user_id;
  if (!userId) return;
  const referral = await findReferral(userId);
  if (!referral || referral.referredSubscriptionId !== sub.id) return;
  const { referrals } = await collections();
  await referrals.updateOne({ userId }, { $set: { subscriptionStatus: sub.status } });
}
