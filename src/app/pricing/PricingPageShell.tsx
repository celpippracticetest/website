"use client";

import Link from "next/link";
import PartnerBanner from "@/components/partners/PartnerBanner";
import Image from "next/image";
import PricingPageClient from "@/components/pages/pricing/PricingPageClient";
import { PlanDiscountExposure } from "@/components/analytics/PlanDiscountExposure";
import AuthButtons from "@/components/pages/landing/AuthButtons";
import type { PricingAbLayout } from "@/lib/pricingAbTest";
import type { SerializedPlan } from "@/types/pricing";

export default function PricingPageShell({
  plans,
  pricingAbLayout,
  pricingAbParticipatesInExperiment,
  planDiscountPercent = 0,
}: {
  plans: SerializedPlan[];
  pricingAbLayout: PricingAbLayout;
  pricingAbParticipatesInExperiment: boolean;
  planDiscountPercent?: number;
}) {
  return (
    <div className="min-h-screen bg-[#eef2f8]">
      <PlanDiscountExposure surface="pricing_page" />
      <header className="border-b border-[#e4e9f2] bg-white/80 backdrop-blur-sm">
        <div className="mx-auto flex h-[64px] max-w-[1280px] items-center justify-between px-4 screen744:px-8">
          <Link href="/" className="flex items-center gap-2">
            <Image
              src="/images/header-logo-left.png"
              alt=""
              width={32}
              height={32}
            />
            <Image
              src="/images/header-logo-right.png"
              alt="CELPIP Practice Test"
              width={84}
              height={40}
              className="h-8 w-auto"
            />
          </Link>
          <div className="flex items-center gap-3">
            <AuthButtons />
          </div>
        </div>
      </header>
      {/* Partner Program v1: green banner (no "See Plans" on pricing) */}
      <div className="px-4 screen744:px-8 [&:has(>*)]:pt-4">
        <PartnerBanner />
      </div>
      <PricingPageClient
        plans={plans}
        pricingAbLayout={pricingAbLayout}
        pricingAbParticipatesInExperiment={pricingAbParticipatesInExperiment}
        planDiscountPercent={planDiscountPercent}
      />
    </div>
  );
}
