import { redirect } from "next/navigation";
import { getHybridCurrentUser } from "@/lib/auth/web-session-server";
import { findPartnerByUserId } from "@/lib/partners/store";

/**
 * The old user referral page. Referrals are partners-only now (Partner Program
 * v1): partners go to their dashboard, everyone else back to practice.
 * Old referral data and withdrawal requests stay in the database / CMS.
 */
export default async function RetiredReferralPage() {
  const session = await getHybridCurrentUser();
  if (!session?.userId) redirect("/");
  const partner = await findPartnerByUserId(session.userId).catch(() => null);
  redirect(partner ? "/partner" : "/practice-overview");
}
