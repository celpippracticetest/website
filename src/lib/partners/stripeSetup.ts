import "server-only";

import type Stripe from "stripe";
import { stripe } from "@/lib/stripe";
import { PARTNER_DISCOUNT_PERCENT } from "@/lib/partners/constants";

/** One coupon for every partner: 50% off, first invoice only, any plan/currency. */
export const PARTNER_COUPON_ID = "partner-50-once";

export async function ensurePartnerCoupon(): Promise<string> {
  try {
    const existing = await stripe.coupons.retrieve(PARTNER_COUPON_ID);
    if (existing.valid !== false) return existing.id;
    throw new Error(`Stripe coupon ${PARTNER_COUPON_ID} exists but is no longer valid`);
  } catch (error) {
    if ((error as { code?: string }).code !== "resource_missing") throw error;
  }
  try {
    const created = await stripe.coupons.create({
      id: PARTNER_COUPON_ID,
      percent_off: PARTNER_DISCOUNT_PERCENT,
      duration: "once",
      name: "Partner 50% off first payment",
      metadata: { source: "partner_program_v1" },
    });
    return created.id;
  } catch (error) {
    if ((error as { code?: string }).code !== "resource_already_exists") throw error;
    return PARTNER_COUPON_ID;
  }
}

/** Promotion code AMAN50 on the shared coupon; Stripe refuses it for anyone who has paid. */
export async function createPartnerPromotionCode(input: {
  code: string;
  partnerId: string;
}): Promise<Stripe.PromotionCode> {
  const coupon = await ensurePartnerCoupon();
  // Stripe SDK types differ between API versions (coupon vs promotion.coupon).
  const params = {
    coupon,
    code: input.code,
    restrictions: { first_time_transaction: true },
    metadata: { partner_id: input.partnerId, source: "partner_program_v1" },
  } as unknown as Stripe.PromotionCodeCreateParams;
  return stripe.promotionCodes.create(params);
}

export async function setPartnerPromotionActive(promotionCodeId: string, active: boolean) {
  await stripe.promotionCodes.update(promotionCodeId, { active });
}

/** partner_id on a promotion code, or null. */
export async function partnerIdFromPromotionCode(
  promotion: string | Stripe.PromotionCode | null | undefined,
): Promise<string | null> {
  if (!promotion) return null;
  try {
    const promo =
      typeof promotion === "string" ? await stripe.promotionCodes.retrieve(promotion) : promotion;
    const id = promo.metadata?.partner_id;
    return typeof id === "string" && id ? id : null;
  } catch {
    return null;
  }
}
