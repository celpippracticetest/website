import { redirect } from "next/navigation";

/**
 * Old user-referral invite landing (/referral?ref=REF-XXXXXX). The user
 * referral program is retired; partner links are /?ref=CODE. Old invite links
 * land on the homepage.
 */
export default function RetiredReferralLanding() {
  redirect("/");
}
