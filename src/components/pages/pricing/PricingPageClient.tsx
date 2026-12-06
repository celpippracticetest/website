"use client";

import { useEffect, useMemo } from "react";
import type { PricingAbLayout } from "@/lib/pricingAbTest";
import { trackEcommerce } from "@/lib/analytics";
import { PricingBrandHeader } from "@/components/pages/pricing/brand/PricingBrandHeader";
import { PricingBrandPlansSection } from "@/components/pages/pricing/brand/PricingBrandPlansSection";
import { PricingBrandFaqSection } from "@/components/pages/pricing/brand/PricingBrandFaqSection";
import { applySitewideDiscount } from "@/lib/sitewidePlanDiscount";
import type { SerializedPlan } from "@/types/pricing";
import { useReferralOffer } from "@/hooks/useReferralOffer";
import { usePartnerOffer } from "@/hooks/usePartnerOffer";
import { PARTNER_DISCOUNT_PERCENT } from "@/lib/partners/constants";

function parsePrice(raw?: string): number {
  if (!raw) return 0;
  const n = Number(String(raw).replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

interface PricingPageClientProps {
  plans: SerializedPlan[];
  pricingAbLayout: PricingAbLayout;
  pricingAbParticipatesInExperiment: boolean;
  planDiscountPercent?: number;
}

export default function PricingPageClient({
  plans,
  pricingAbLayout,
  pricingAbParticipatesInExperiment,
  planDiscountPercent: abDiscountPercent = 0,
}: PricingPageClientProps) {
  // Referred users: show their 20% (checkout applies the larger discount).
  const referralOffer = useReferralOffer();
  const nonPartnerPercent = Math.max(abDiscountPercent, referralOffer?.percent ?? 0);
  // Partner Program v1: the partner offer beats every other offer.
  const partnerOffer = usePartnerOffer();
  const planDiscountPercent = partnerOffer ? PARTNER_DISCOUNT_PERCENT : nonPartnerPercent;
  const pricingCheckoutFields = useMemo(() => {
    if (!pricingAbParticipatesInExperiment) return undefined;
    return { pricing_ab_layout: pricingAbLayout };
  }, [pricingAbLayout, pricingAbParticipatesInExperiment]);

  useEffect(() => {
    if (!pricingAbParticipatesInExperiment) return;
    if (typeof window === "undefined") return;
    const key = `pricing_ab_pv_${pricingAbLayout}`;
    if (sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, "1");
    void fetch("/api/analytics/pricing-ab-event", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ eventType: "page_view", layout: pricingAbLayout }),
    });
  }, [pricingAbLayout, pricingAbParticipatesInExperiment]);

  useEffect(() => {
    if (!plans.length) return;
    const items = plans
      .filter((p) => p.type !== "Free")
      .map((p, index) => ({
        item_id:
          p.stripePriceId || p.stripeProductId || p.type || `plan_${index}`,
        item_name: p.planTitle || p.title || p.type,
        price:
          planDiscountPercent > 0
            ? applySitewideDiscount(parsePrice(p.price), planDiscountPercent)
            : parsePrice(p.price),
        quantity: 1,
        index,
      }));
    if (!items.length) return;
    trackEcommerce.viewItemList(items, "pricing_plans", "Pricing Plans");
  }, [plans, planDiscountPercent]);

  return (
    <div className="flex min-h-[calc(100vh-64px)] flex-col items-center bg-[#eef2f8] px-6 pb-[72px] pt-14 box-border">
      <div className="flex w-full max-w-[1060px] flex-col items-center">
        <PricingBrandHeader discountPercent={partnerOffer ? 0 : planDiscountPercent} />
        <PricingBrandPlansSection
          plans={plans}
          pricingCheckoutFields={pricingCheckoutFields}
          featuredPlan="Monthly"
          showPerWeek
          discountPercent={planDiscountPercent}
          partnerOffer={Boolean(partnerOffer)}
        />
        <div className="mt-16 w-full">
          <PricingBrandFaqSection />
        </div>
      </div>
    </div>
  );
}
