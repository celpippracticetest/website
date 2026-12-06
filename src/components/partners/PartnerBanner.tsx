"use client";

/**
 * Partner Program v1: green partner banner, under the header on every page,
 * for visitors with a valid partner link or referred users who haven't paid.
 * Close hides it for the browser session. `floating`: inside the fixed
 * marketing header, so it publishes its height (--cpt-banner-h) for the page.
 */

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { X } from "lucide-react";
import { usePartnerOffer } from "@/hooks/usePartnerOffer";

const CLOSED_KEY = "cpt_partner_banner_closed";

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join("");
}

export default function PartnerBanner({ floating = false }: { floating?: boolean }) {
  const offer = usePartnerOffer();
  const pathname = usePathname();
  const [closed, setClosed] = useState(true);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      setClosed(sessionStorage.getItem(CLOSED_KEY) === "1");
    } catch {
      setClosed(false);
    }
  }, []);

  const visible = Boolean(offer) && !closed;

  useEffect(() => {
    if (!floating) return;
    const root = document.documentElement;
    const el = ref.current;
    if (!visible || !el) {
      root.style.removeProperty("--cpt-banner-h");
      return;
    }
    const update = () => root.style.setProperty("--cpt-banner-h", `${el.offsetHeight + 8}px`);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.removeProperty("--cpt-banner-h");
    };
  }, [floating, visible]);

  if (!visible || !offer) return null;
  const onPricing = pathname === "/pricing" || pathname?.startsWith("/pricing/");

  return (
    <div
      ref={ref}
      role="status"
      className={`pointer-events-auto flex w-full items-center gap-3 border border-[#C9EED6] bg-[#E9F9EF] py-1 pr-1 pl-3 text-[#212E42] screen744:rounded-[12px] ${
        floating ? "mt-2 max-w-[1156px] screen744:mx-[24px] screen1280:mx-0" : "mx-auto mb-3 max-w-[1156px]"
      }`}
    >
      <span
        aria-hidden
        className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full bg-[#FCE8D8] text-[11px] font-bold text-[#C2432F]"
      >
        {initials(offer.name)}
      </span>
      <p className="m-0 min-w-0 flex-1 py-2 text-[13px] leading-[18px] screen744:text-[14px] screen744:leading-5">
        <strong>
          {offer.name}&apos;s code {offer.code} is saved.
        </strong>{" "}
        <span className="text-[#2E7D4F]">50% off your first payment, applied at checkout.</span>
        {!onPricing ? (
          <>
            {" "}
            <Link href="/pricing" className="font-semibold whitespace-nowrap text-[#2554D6] underline-offset-2 hover:underline">
              See Plans
            </Link>
          </>
        ) : null}
      </p>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={() => {
          setClosed(true);
          try {
            sessionStorage.setItem(CLOSED_KEY, "1");
          } catch {
            // private mode: hidden for this page only
          }
        }}
        className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-transparent text-[#2E7D4F] hover:bg-[#D6F2E0]"
      >
        <X className="h-[18px] w-[18px]" aria-hidden />
      </button>
    </div>
  );
}
