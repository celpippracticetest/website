"use client";

/**
 * Partner Program v1: the visitor's partner offer ({ name, code }) or null.
 * Signed out: from the cpt_ref link cookie. Signed in: referred and never paid
 * (the server saves a pending link cookie to the account on this call).
 */

import { useEffect, useState } from "react";
import { useHybridWebUser } from "@/hooks/useHybridWebUser";

export type PartnerOfferInfo = { name: string; code: string };

const cache = new Map<string, Promise<PartnerOfferInfo | null>>();

function loadOffer(key: string): Promise<PartnerOfferInfo | null> {
  let p = cache.get(key);
  if (!p) {
    p = fetch("/api/partners/offer", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : { offer: null }))
      .then((d: { offer?: PartnerOfferInfo | null }) => d.offer ?? null)
      .catch(() => null);
    cache.set(key, p);
  }
  return p;
}

export function usePartnerOffer(): PartnerOfferInfo | null {
  const { user, isLoaded } = useHybridWebUser();
  const key = isLoaded ? ((user?.id as string | undefined) ?? "guest") : null;
  const [state, setState] = useState<{ key: string; offer: PartnerOfferInfo | null } | null>(null);

  useEffect(() => {
    if (!key) return;
    // Signed-out visitors without the link cookie can't have an offer: skip the request.
    if (key === "guest" && !/(?:^|;\s*)cpt_ref=/.test(document.cookie)) {
      setState({ key, offer: null });
      return;
    }
    let cancelled = false;
    void loadOffer(key).then((offer) => {
      if (!cancelled) setState({ key, offer });
    });
    return () => {
      cancelled = true;
    };
  }, [key]);

  return state && state.key === key ? state.offer : null;
}
