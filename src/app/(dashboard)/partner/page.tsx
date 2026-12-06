import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getHybridCurrentUser } from "@/lib/auth/web-session-server";
import { findPartnerByUserId } from "@/lib/partners/store";
import { partnerDashboard } from "@/lib/partners/admin";
import { publicSiteOrigin } from "@/lib/seo/publicSite";
import PartnerDashboard from "@/components/partners/PartnerDashboard";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Partner Dashboard | CELPIP Practice Test",
  robots: { index: false, follow: false },
};

/** Partner Program v1 dashboard: only for users with a partner row; everyone else gets a 404. */
export default async function PartnerPage() {
  const session = await getHybridCurrentUser();
  if (!session?.userId) notFound();
  const partner = await findPartnerByUserId(session.userId);
  if (!partner) notFound();

  const data = await partnerDashboard(partner);
  const host = publicSiteOrigin().replace(/^https?:\/\//, "");
  return <PartnerDashboard data={data} shareLink={`${host}/?ref=${partner.code.toLowerCase()}`} />;
}
