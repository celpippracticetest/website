import type { Metadata } from "next";
import PartnersLanding from "@/components/partners/PartnersLanding";
import { pageSeo } from "@/lib/seo/pageSeo";

export const metadata: Metadata = pageSeo("/partners");

/** Partner Program v1 public landing page. */
export default function PartnersPage() {
  return <PartnersLanding />;
}
