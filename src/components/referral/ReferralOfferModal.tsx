"use client";

/**
 * Shown after each login to a user who was referred (emailed invite to their
 * address, or an invite link they opened) and hasn't used the discount yet.
 * Their personal 20% code is applied automatically at checkout.
 */

import { useEffect, useRef, useState } from "react";
import { Gift, X } from "lucide-react";
import useStore from "@/store";
import { useHybridWebUser } from "@/hooks/useHybridWebUser";
import { useReferralOffer } from "@/hooks/useReferralOffer";
import { usePartnerOffer } from "@/hooks/usePartnerOffer";

/** Per tab session: shown once per login (a sign-in in this tab shows it again). */
const SEEN_KEY = "referral_offer_seen";

function formatDate(iso: string): string | null {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString(undefined, { month: "long", day: "numeric", year: "numeric" });
}

export default function ReferralOfferModal() {
  const { user, isLoaded } = useHybridWebUser();
  const referralOffer = useReferralOffer();
  // A partner offer (50%) replaces the 20% referral offer.
  const partnerOffer = usePartnerOffer();
  const offer = partnerOffer ? null : referralOffer;
  const openPremiumPlanModal = useStore((s) => s.openPremiumPlanModal);
  const [open, setOpen] = useState(false);
  const wasSignedOut = useRef(false);
  const userId = (user?.id as string | undefined) ?? null;

  // A fresh sign-in in this tab counts as a new login.
  useEffect(() => {
    if (!isLoaded) return;
    if (!userId) {
      wasSignedOut.current = true;
      return;
    }
    if (wasSignedOut.current) {
      wasSignedOut.current = false;
      try {
        sessionStorage.removeItem(`${SEEN_KEY}:${userId}`);
      } catch {
        // storage blocked: fine, we'll just show it
      }
    }
  }, [isLoaded, userId]);

  useEffect(() => {
    if (!offer || !userId) return;
    let seen = false;
    try {
      seen = sessionStorage.getItem(`${SEEN_KEY}:${userId}`) === "1";
    } catch {
      seen = false;
    }
    if (seen) return;
    setOpen(true);
    try {
      sessionStorage.setItem(`${SEEN_KEY}:${userId}`, "1");
    } catch {
      // ignore
    }
  }, [offer, userId]);

  if (!open || !offer) return null;

  const close = () => setOpen(false);
  const until = offer.expiresAt ? formatDate(offer.expiresAt) : null;
  const who = offer.inviterName ? offer.inviterName : "A friend";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="referral-offer-title"
      className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/50 px-4"
      onClick={close}
    >
      <div
        className="relative w-full max-w-[420px] rounded-[20px] bg-white p-6 text-center shadow-2xl screen744:p-8"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={close}
          aria-label="Close"
          className="absolute top-3 right-3 flex h-10 w-10 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[#76808F] hover:bg-[#F4F7FF]"
        >
          <X className="h-5 w-5" aria-hidden />
        </button>
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#FFF1E8] text-[#E07A45]">
          <Gift className="h-7 w-7" aria-hidden />
        </div>
        <h2 id="referral-offer-title" className="mt-4 mb-0 text-[22px] font-bold text-[#212E42]">
          {who} invited you!
        </h2>
        <p className="mt-2 mb-0 text-[15px] leading-[22px] text-[#37465C]">
          You were referred to CELPIP Practice Test. Get{" "}
          <strong className="text-[#212E42]">{offer.percent}% off</strong> your first
          subscription. It&apos;s applied automatically at checkout.
        </p>
        {offer.code ? (
          <div className="mt-4 inline-flex items-center gap-2 rounded-full border border-dashed border-[#E07A45] bg-[#FFF8F3] px-4 py-1.5 text-[13px] text-[#37465C]">
            Your code <span className="font-bold tracking-[0.04em] text-[#212E42]">{offer.code}</span>
          </div>
        ) : null}
        {until ? (
          <p className="mt-2 mb-0 text-[12px] text-[#76808F]">Valid until {until}</p>
        ) : null}
        <button
          type="button"
          onClick={() => {
            close();
            openPremiumPlanModal();
          }}
          className="mt-6 h-12 w-full cursor-pointer rounded-full border-0 bg-[#4A7DFF] text-[15px] font-semibold text-white hover:bg-[#3D6FE8]"
        >
          Get {offer.percent}% off
        </button>
        <button
          type="button"
          onClick={close}
          className="mt-2 h-10 w-full cursor-pointer rounded-full border-0 bg-transparent text-[14px] font-medium text-[#76808F] hover:text-[#37465C]"
        >
          Maybe later
        </button>
      </div>
    </div>
  );
}
