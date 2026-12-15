import type { SerializedPlan } from "@/types/pricing";

/**
 * Raw /api/plans documents -> SerializedPlan. Lives here (not in the pricing
 * popup) so pages can use it without pulling in the popup and framer-motion.
 */
export function toSerializedPlans(plans: unknown[]): SerializedPlan[] {
  return plans.map((raw) => {
    const plan = raw as Record<string, unknown>;
    return {
      _id: typeof plan._id === "string" ? plan._id : undefined,
      title: String(plan.title ?? ""),
      type: String(plan.type ?? ""),
      planTitle: String(plan.planTitle ?? plan.title ?? ""),
      oldPrice: String(plan.oldPrice ?? ""),
      price: String(plan.price ?? ""),
      discount: String(plan.discount ?? ""),
      buttonTitle: String(plan.buttonTitle ?? "Get Premium"),
      features: Array.isArray(plan.features) ? plan.features.map(String) : [],
      billingInterval:
        plan.billingInterval as SerializedPlan["billingInterval"],
      billingIntervalCount:
        typeof plan.billingIntervalCount === "number"
          ? plan.billingIntervalCount
          : undefined,
      stripeProductId:
        typeof plan.stripeProductId === "string"
          ? plan.stripeProductId
          : undefined,
      stripePriceId:
        typeof plan.stripePriceId === "string" ? plan.stripePriceId : undefined,
      currency: typeof plan.currency === "string" ? plan.currency : undefined,
      iconType: plan.iconType as SerializedPlan["iconType"],
      iconWrapperColor:
        typeof plan.iconWrapperColor === "string"
          ? plan.iconWrapperColor
          : undefined,
      order: typeof plan.order === "number" ? plan.order : undefined,
    };
  });
}
