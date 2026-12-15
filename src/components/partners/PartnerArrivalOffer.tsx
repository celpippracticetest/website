"use client";

/**
 * Partner Program v1: homepage "Your offer" for a logged-out visitor with a
 * partner link. The card (and its /api/plans request) loads only for them,
 * so ordinary homepage visitors download nothing extra.
 */

import dynamic from "next/dynamic";
import { useHybridWebUser } from "@/hooks/useHybridWebUser";
import { usePartnerOffer } from "@/hooks/usePartnerOffer";

const PartnerArrivalOfferCard = dynamic(() => import("./PartnerArrivalOfferCard"), { ssr: false });

export default function PartnerArrivalOffer() {
  const { isSignedIn, isLoaded } = useHybridWebUser();
  const offer = usePartnerOffer();
  if (!isLoaded || isSignedIn || !offer) return null;
  return <PartnerArrivalOfferCard />;
}
