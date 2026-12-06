"use client";

/** Partner Program v1: first avatar-menu item, partners only, with the "Owed to you" chip. */

import { useEffect, useState } from "react";
import Link from "next/link";
import { BarChart3 } from "lucide-react";
import { useHybridWebUser } from "@/hooks/useHybridWebUser";

type Me = { code: string; owedCad: number } | null;
const cache = new Map<string, Promise<Me>>();

function loadMe(userId: string): Promise<Me> {
  let p = cache.get(userId);
  if (!p) {
    p = fetch("/api/partners/me", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : { partner: null }))
      .then((d: { partner?: Me }) => d.partner ?? null)
      .catch(() => null);
    cache.set(userId, p);
  }
  return p;
}

export default function PartnerMenuItem() {
  const { user, isLoaded } = useHybridWebUser();
  const userId = isLoaded ? ((user?.id as string | undefined) ?? null) : null;
  const [me, setMe] = useState<Me>(null);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    void loadMe(userId).then((m) => {
      if (!cancelled) setMe(m);
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  if (!me) return null;
  const owedDollars = Math.round(me.owedCad / 100);
  return (
    <Link
      href="/partner"
      role="menuitem"
      className="mx-1.5 mb-1 flex items-center gap-2.5 rounded-[8px] bg-[#EEF3FF] px-3 py-2.5 text-[15px] font-semibold text-[#212E42] no-underline"
    >
      <BarChart3 className="h-[18px] w-[18px] shrink-0 text-[#2554D6]" aria-hidden />
      <span className="flex-1">Partner Dashboard</span>
      {owedDollars > 0 ? (
        <span className="rounded-full bg-[#D7F5EC] px-2 py-0.5 text-[12px] font-semibold text-[#0B7D64]">
          C${owedDollars}
        </span>
      ) : null}
    </Link>
  );
}
