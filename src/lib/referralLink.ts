/**
 * The shareable referral link: /referral?ref=CODE&inviter=Name.
 * `inviter` is shown to the friend ("Your friend Sam gave you 20% off"), so it
 * is the user's name only — never their email or internal user id.
 */
export function buildReferralLink(
  baseUrl: string,
  code: string,
  user: { firstName?: string | null; lastName?: string | null } | null | undefined,
): string {
  const name = [user?.firstName, user?.lastName]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(" ");
  const params = new URLSearchParams({ ref: code });
  if (name) params.set("inviter", name);
  return `${baseUrl}/referral?${params.toString()}`;
}

/** Query value, or null for missing / "null" / "undefined" (from old broken links). */
export function cleanReferralParam(value: string | null | undefined): string | null {
  const v = value?.trim();
  if (!v || v === "null" || v === "undefined") return null;
  return v;
}
