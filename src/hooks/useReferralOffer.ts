"use client";

import { useEffect, useState } from "react";
import { useHybridWebUser } from "@/hooks/useHybridWebUser";

export type ReferralOffer = {
  percent: number;
  code: string;
  expiresAt: string;
  inviterName: string | null;
};

const cache = new Map<string, Promise<ReferralOffer | null>>();

function loadOffer(userId: string): Promise<ReferralOffer | null> {
  let pending = cache.get(userId);
  if (!pending) {
    pending = fetch("/api/referrals/my-offer", { credentials: "same-origin" })
      .then((res) => (res.ok ? res.json() : { offer: null }))
      .then((data: { offer?: ReferralOffer | null }) => data.offer ?? null)
      .catch(() => null);
    cache.set(userId, pending);
  }
  return pending;
}

/** The signed-in user's referral discount (20% off the first payment), or null. */
export function useReferralOffer(): ReferralOffer | null {
  const { user, isLoaded } = useHybridWebUser();
  const userId = isLoaded ? (user?.id as string | undefined) ?? null : null;
  const [state, setState] = useState<{ userId: string; offer: ReferralOffer | null } | null>(null);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    void loadOffer(userId).then((offer) => {
      if (!cancelled) setState({ userId, offer });
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  return state && state.userId === userId ? state.offer : null;
}
