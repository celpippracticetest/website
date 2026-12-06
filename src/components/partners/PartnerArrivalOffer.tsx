"use client";

/**
 * Partner Program v1: "Your offer" block on the homepage for a logged-out
 * visitor who arrived with a valid partner link. Always the Monthly plan,
 * priced for the visitor's region.
 */

import { useMemo } from "react";
import Link from "next/link";
import { useHybridWebUser } from "@/hooks/useHybridWebUser";
import { usePartnerOffer } from "@/hooks/usePartnerOffer";
import { usePlans } from "@/hooks/usePlans";
import { toSerializedPlans } from "@/components/premium-plan/PremiumPaywallOverlay";
import { groupPlansByDuration } from "@/lib/pricingPlanSections";
import { getPlanPriceDisplay } from "@/lib/brandPlanPricing";
import { PARTNER_DISCOUNT_PERCENT } from "@/lib/partners/constants";

export default function PartnerArrivalOffer() {
  const { isSignedIn, isLoaded } = useHybridWebUser();
  const offer = usePartnerOffer();
  const { plans } = usePlans();
  const monthly = useMemo(() => {
    const grouped = groupPlansByDuration(toSerializedPlans(plans));
    return grouped.find((s) => s.key === "monthly")?.plus?.plan ?? null;
  }, [plans]);

  if (!isLoaded || isSignedIn || !offer) return null;
  const display = getPlanPriceDisplay(monthly, "monthly", {
    showPerWeek: false,
    discountPercent: PARTNER_DISCOUNT_PERCENT,
    partnerOffer: true,
  });

  return (
    <section aria-labelledby="partner-offer-heading" className="mx-auto w-full max-w-[420px] px-5 pt-2 pb-10">
      <h2 id="partner-offer-heading" className="m-0 mb-3 text-[20px] font-extrabold text-[#212E42]">
        Your offer
      </h2>
      <article className="relative flex flex-col rounded-[20px] border-2 border-[#4D7EF7] bg-white p-[26px] shadow-[0_18px_40px_rgba(77,126,247,0.18)]">
        <div className="-mx-[26px] -mt-[26px] flex items-center gap-2 rounded-t-[18px] bg-[#EAF1FE] px-[26px] py-4">
          <span className="text-[17px] font-bold text-[#3D6FE8]">Monthly</span>
          <span className="rounded-full bg-[#FFF1E8] px-[9px] py-[3px] text-[11px] font-bold text-[#E07A45]">
            {PARTNER_DISCOUNT_PERCENT}% OFF
          </span>
        </div>
        <div className="mt-5 flex flex-wrap items-baseline gap-x-2 gap-y-1">
          {display.compareAtPrice ? (
            <span className="text-[18px] font-semibold text-[#98A2B3] line-through">{display.compareAtPrice}</span>
          ) : null}
          <span className="text-[34px] font-extrabold tracking-[-0.02em] text-[#111827] tabular-nums">
            {display.price}
          </span>
        </div>
        <p className="mt-0.5 mb-0 text-[12px] text-[#98A2B3]">
          {display.thenLabel ?? ""} · applied at checkout
        </p>
        <Link
          href="/pricing"
          className="mt-[18px] flex w-full items-center justify-center rounded-full bg-[#2554D6] py-[13px] text-[15px] font-semibold text-white no-underline shadow-[3px_3px_0_#C9D5F5]"
        >
          See All Plans
        </Link>
      </article>
      <p className="mt-3 mb-0 text-center text-[13px] text-[#5B6B82]">Try it free first. Your code stays saved.</p>
    </section>
  );
}
