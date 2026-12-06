import { appUserAdmin } from "@/lib/auth/server-auth";
import { partnerOfferForUser } from "@/lib/partners/attribution";
import { PARTNER_REF_COOKIE } from "@/lib/partners/constants";
import { claimEmailInviteAtCheckout } from "@/lib/referrals/claimReferral";
import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";

import { requireAuthenticatedRequest } from "@/lib/auth/request-auth";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { stripe } from "@/lib/stripe";
import { stripeCheckoutPaymentMethodParams } from "@/lib/stripeCheckoutPaymentMethods";
import { getRequestCountry } from "@/lib/clientIpGeo";
import { getDb } from "@/lib/appDocumentsClient";
import { loadActivePlansWithStripePrices } from "@/lib/loadActivePlansWithStripePrices";
import { hasPaidPracticeAccess } from "@/lib/subscriptionAccess";
import { resolveStripePriceForCountry } from "@/lib/stripeRegionalPricing";
import { resolveCheckoutDiscount } from "@/lib/sitewidePlanCoupon";
import { SITEWIDE_PLAN_DISCOUNT_PERCENT } from "@/lib/sitewidePlanDiscount";
import {
  ACQUISITION_ATTRIBUTION_COOKIE,
  flatAcquisitionFromCookie,
} from "@/lib/attributionCookie";
import {
  normalizeAppClientPlatform,
  parseAppClientPlatform,
  type AppClientPlatform,
} from "@/lib/appClientPlatform";

type UserMetadata = Record<string, unknown>;

function getBaseAppUrl(request: NextRequest): string {
  const envUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (envUrl) {
    return envUrl.replace(/\/$/, "");
  }

  const origin = request.headers.get("origin")?.trim();
  if (origin) {
    return origin.replace(/\/$/, "");
  }

  return "https://celpippracticetest.com";
}

function getMobileReturnUrl(baseUrl: string, status: string): string {
  return `${baseUrl}/mobile-checkout-complete?status=${encodeURIComponent(status)}`;
}

function getPrimaryEmailAddress(user: any): string | null {
  const primaryId = user.primaryEmailAddressId;
  const primary = user.emailAddresses?.find(
    (email: { id: string; emailAddress: string }) => email.id === primaryId
  );

  return primary?.emailAddress || user.emailAddresses?.[0]?.emailAddress || null;
}

function getAuthorizedPromotionId(metadata: UserMetadata): string | null {
  const promotionId = metadata.referralPromotionId;
  return typeof promotionId === "string" && promotionId.trim()
    ? promotionId.trim()
    : null;
}

function hasActiveReferralDiscount(metadata: UserMetadata): boolean {
  return (
    Boolean(metadata.referralCode) &&
    metadata.referralActive !== false &&
    metadata.referralDiscountActive !== false &&
    metadata.referralDiscountUsed !== true
  );
}

function hasActivePartnerRefereeDiscount(metadata: UserMetadata): boolean {
  return (
    Boolean(metadata.partnerReferralPromotionId) &&
    metadata.partnerReferralDiscountUsed !== true &&
    metadata.partnerReferralDiscountActive !== false &&
    Boolean(metadata.partnerId)
  );
}

async function resolvePromotionCode(
  request: NextRequest,
  userId: string,
  email: string,
  metadata: UserMetadata
): Promise<{
  promotionCode: string | null;
  referralDiscountApplied: boolean;
  partnerDiscountApplied: boolean;
}> {
  const referralPromotionId = getAuthorizedPromotionId(metadata);
  const baseUrl = getBaseAppUrl(request);

  if (referralPromotionId && hasActiveReferralDiscount(metadata)) {
    let isExpired = false;

    const expiryValue = metadata.referralDiscountExpiry;
    if (typeof expiryValue === "string" && expiryValue.trim()) {
      const expiryDate = new Date(expiryValue);
      if (!Number.isNaN(expiryDate.getTime()) && expiryDate <= new Date()) {
        isExpired = true;
      }
    }

    if (!isExpired) {
      try {
        const promotionCodeDetails =
          await stripe.promotionCodes.retrieve(referralPromotionId);
        const couponDetails =
          typeof promotionCodeDetails.coupon === "string"
            ? await stripe.coupons.retrieve(promotionCodeDetails.coupon)
            : promotionCodeDetails.coupon;

        if (
          couponDetails.redeem_by &&
          couponDetails.redeem_by < Math.floor(Date.now() / 1000)
        ) {
          isExpired = true;
        }
      } catch (error) {
        console.error("Failed to validate referral discount", error);
        isExpired = true;
      }
    }

    if (!isExpired) {
      return {
        promotionCode: referralPromotionId,
        referralDiscountApplied: true,
        partnerDiscountApplied: false,
      };
    }
  }

  if (metadata.referralCode && !referralPromotionId) {
    try {
      const response = await fetch(`${baseUrl}/api/referrals/apply-discount`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          referralCode: metadata.referralCode,
          userId,
          userEmail: email,
        }),
      });

      if (response.ok) {
        const client = await appUserAdmin();
        const refreshedUser = await client.users.getUser(userId);
        const refreshedPromotionId = getAuthorizedPromotionId(
          (refreshedUser.publicMetadata ?? {}) as UserMetadata
        );

        if (refreshedPromotionId) {
          return {
            promotionCode: refreshedPromotionId,
            referralDiscountApplied: true,
            partnerDiscountApplied: false,
          };
        }
      }
    } catch (error) {
      console.error("Failed to apply referral discount for mobile", error);
    }
  }

  const partnerPromoId =
    typeof metadata.partnerReferralPromotionId === "string"
      ? metadata.partnerReferralPromotionId.trim()
      : "";
  if (partnerPromoId && hasActivePartnerRefereeDiscount(metadata)) {
    let isExpired = false;
    const expiryValue = metadata.partnerReferralDiscountExpiry;
    if (typeof expiryValue === "string" && expiryValue.trim()) {
      const expiryDate = new Date(expiryValue);
      if (!Number.isNaN(expiryDate.getTime()) && expiryDate <= new Date()) {
        isExpired = true;
      }
    }
    if (!isExpired) {
      try {
        const promotionCodeDetails =
          await stripe.promotionCodes.retrieve(partnerPromoId);
        const couponDetails =
          typeof promotionCodeDetails.coupon === "string"
            ? await stripe.coupons.retrieve(promotionCodeDetails.coupon)
            : promotionCodeDetails.coupon;
        if (
          couponDetails.redeem_by &&
          couponDetails.redeem_by < Math.floor(Date.now() / 1000)
        ) {
          isExpired = true;
        }
        if (!promotionCodeDetails.active) {
          isExpired = true;
        }
      } catch (error) {
        console.error("Failed to validate partner referee discount", error);
        isExpired = true;
      }
    }
    if (!isExpired) {
      return {
        promotionCode: partnerPromoId,
        referralDiscountApplied: false,
        partnerDiscountApplied: true,
      };
    }
  }

  return {
    promotionCode: null,
    referralDiscountApplied: false,
    partnerDiscountApplied: false,
  };
}

function toMetadataValue(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }

  return "";
}

function readStringValue(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function mobileCheckoutAppPlatform(
  request: NextRequest,
  body: Record<string, unknown>,
  publicMetadata: UserMetadata
): AppClientPlatform {
  const fromBody = normalizeAppClientPlatform(body.app_platform);
  if (fromBody) return fromBody;
  const fromUser =
    normalizeAppClientPlatform(publicMetadata.app_platform) ??
    normalizeAppClientPlatform(publicMetadata.platform);
  if (fromUser) return fromUser;
  return parseAppClientPlatform(request.headers.get("user-agent") || "");
}

function checkoutError(error: string, code: string, status: number) {
  return NextResponse.json({ error, code }, { status });
}

/**
 * Pre-payment checks: the account must be active (not banned) and must not
 * already have a paid plan, so nobody is charged twice or while suspended.
 * Returns an error response to send, or null when the user may pay.
 */
async function verifyUserCanPurchase(
  publicMetadata: UserMetadata,
  supabaseAuthUserId: string | null
): Promise<NextResponse | null> {
  if (supabaseAuthUserId) {
    const admin = getSupabaseAdmin();
    if (admin) {
      const { data, error } = await admin.auth.admin.getUserById(supabaseAuthUserId);
      if (error || !data.user) {
        return checkoutError("Your account could not be verified. Please sign in again.", "account_not_found", 401);
      }
      const bannedUntil = data.user.banned_until ? new Date(data.user.banned_until) : null;
      if (bannedUntil && !Number.isNaN(bannedUntil.getTime()) && bannedUntil > new Date()) {
        return checkoutError("This account is suspended. Please contact support.", "account_suspended", 403);
      }
    }
  }

  // A plan whose end date has already passed (but wasn't cleared yet) must not
  // stop the user from subscribing again.
  const expiresAt = readStringValue(publicMetadata.planExpiresAt);
  const expiry = expiresAt ? new Date(expiresAt) : null;
  const planExpired = Boolean(expiry && !Number.isNaN(expiry.getTime()) && expiry <= new Date());

  if (!planExpired && hasPaidPracticeAccess(toMetadataValue(publicMetadata.plan))) {
    return checkoutError(
      "You already have an active subscription. Manage it from your account instead of buying again.",
      "already_subscribed",
      409
    );
  }

  return null;
}

/** The product must be one of the active plans the app shows (same source as /api/plans/available). */
async function isActivePlanProduct(productId: string, country: string | null): Promise<boolean> {
  const db = await getDb();
  const plans = await loadActivePlansWithStripePrices(db, { country });
  return plans.some((plan) => plan.stripeProductId === productId);
}

export async function POST(request: NextRequest) {
  try {
    const { user, userId, mobileAuthKind, supabaseAuthUserId } =
      await requireAuthenticatedRequest(request);
    if (!user) {
      return checkoutError("Please sign in to continue.", "unauthorized", 401);
    }

    const body = await request.json().catch(() => ({}));
    const productId =
      typeof body?.productId === "string" ? body.productId.trim() : "";

    if (!productId) {
      return checkoutError("Product ID is required.", "missing_product", 400);
    }

    const email = getPrimaryEmailAddress(user);
    if (!email) {
      return checkoutError(
        "Your account needs an email address before you can subscribe.",
        "missing_email",
        400
      );
    }

    const blocked = await verifyUserCanPurchase(
      (user.publicMetadata ?? {}) as UserMetadata,
      supabaseAuthUserId ?? (mobileAuthKind === "supabase" ? userId : null)
    );
    if (blocked) return blocked;

    if (!(await isActivePlanProduct(productId, getRequestCountry(request)))) {
      return checkoutError("This plan is not available.", "invalid_plan", 400);
    }

    const product = await stripe.products.retrieve(productId, {
      expand: ["default_price"],
    });
    const defaultPrice = product.default_price;

    if (!defaultPrice) {
      return NextResponse.json(
        { error: "Selected product does not have a default price." },
        { status: 400 }
      );
    }

    const catalogPrice =
      typeof defaultPrice === "string"
        ? await stripe.prices.retrieve(defaultPrice)
        : (defaultPrice as Stripe.Price);
    const price = await resolveStripePriceForCountry(
      catalogPrice,
      getRequestCountry(request)
    );
    const mode = price.recurring ? "subscription" : "payment";
    let publicMetadata = (user.publicMetadata ?? {}) as UserMetadata;
    // Invite links open the app (no invite cookie): apply an emailed invite now.
    const claimedReferralMeta = await claimEmailInviteAtCheckout({
      userId,
      email,
      metadata: publicMetadata as Record<string, unknown>,
    });
    if (claimedReferralMeta) publicMetadata = claimedReferralMeta as UserMetadata;
    const appPlatform = mobileCheckoutAppPlatform(
      request,
      body && typeof body === "object" ? (body as Record<string, unknown>) : {},
      publicMetadata
    );
    const firstTouch =
      typeof publicMetadata.firstTouch === "object" && publicMetadata.firstTouch
        ? (publicMetadata.firstTouch as UserMetadata)
        : {};
    const lastTouch =
      typeof publicMetadata.lastTouch === "object" && publicMetadata.lastTouch
        ? (publicMetadata.lastTouch as UserMetadata)
        : {};
    const { promotionCode, referralDiscountApplied, partnerDiscountApplied } =
      await resolvePromotionCode(request, userId, email, publicMetadata);
    const unitAmountCents =
      typeof price.unit_amount === "number" ? price.unit_amount : null;
    // Partner Program v1: referred + never paid -> only the partner code.
    const partnerOffer = await partnerOfferForUser({
      userId,
      metadata: publicMetadata as Record<string, unknown>,
      cookieCode: request.cookies.get(PARTNER_REF_COOKIE)?.value,
    }).catch(() => null);
    const checkoutDiscount = partnerOffer
      ? ({ kind: "promotion", promotionCode: partnerOffer.partner.stripePromotionCodeId } as const)
      : await resolveCheckoutDiscount({
          promotionCode,
          unitAmountCents,
        });
    const sitewideDiscountApplied = checkoutDiscount.kind === "sitewide";
    const baseUrl = getBaseAppUrl(request);
    const acqCk = flatAcquisitionFromCookie(
      request.cookies.get(ACQUISITION_ATTRIBUTION_COOKIE)?.value
    );
    const attributionMetadata = {
      utm_source:
        readStringValue(body?.utm_source) ||
        readStringValue(acqCk.utm_source) ||
        readStringValue(lastTouch.source) ||
        readStringValue(publicMetadata.utm_source) ||
        "",
      utm_medium:
        readStringValue(body?.utm_medium) ||
        readStringValue(acqCk.utm_medium) ||
        readStringValue(lastTouch.medium) ||
        readStringValue(publicMetadata.utm_medium) ||
        "",
      utm_campaign:
        readStringValue(body?.utm_campaign) ||
        readStringValue(acqCk.utm_campaign) ||
        readStringValue(body?.google_ads_campaign_id) ||
        readStringValue(acqCk.google_ads_campaign_id) ||
        readStringValue(lastTouch.campaign) ||
        readStringValue(publicMetadata.utm_campaign) ||
        "",
      google_ads_campaign_id:
        readStringValue(body?.google_ads_campaign_id) ||
        readStringValue(acqCk.google_ads_campaign_id) ||
        "",
      utm_content:
        readStringValue(body?.utm_content) ||
        readStringValue(acqCk.utm_content) ||
        readStringValue(lastTouch.content) ||
        readStringValue(publicMetadata.utm_content) ||
        "",
      utm_term:
        readStringValue(body?.utm_term) ||
        readStringValue(acqCk.utm_term) ||
        readStringValue(lastTouch.term) ||
        readStringValue(publicMetadata.utm_term) ||
        "",
      gclid:
        readStringValue(body?.gclid) ||
        readStringValue(acqCk.gclid) ||
        readStringValue(lastTouch.gclid) ||
        readStringValue(publicMetadata.gclid) ||
        "",
      gbraid:
        readStringValue(body?.gbraid) ||
        readStringValue(acqCk.gbraid) ||
        readStringValue(lastTouch.gbraid) ||
        readStringValue(publicMetadata.gbraid) ||
        "",
      wbraid:
        readStringValue(body?.wbraid) ||
        readStringValue(acqCk.wbraid) ||
        readStringValue(lastTouch.wbraid) ||
        readStringValue(publicMetadata.wbraid) ||
        "",
      fbclid:
        readStringValue(body?.fbclid) ||
        readStringValue(acqCk.fbclid) ||
        readStringValue(lastTouch.fbclid) ||
        readStringValue(publicMetadata.fbclid) ||
        "",
      msclkid:
        readStringValue(body?.msclkid) ||
        readStringValue(acqCk.msclkid) ||
        readStringValue(lastTouch.msclkid) ||
        readStringValue(publicMetadata.msclkid) ||
        "",
      ttclid:
        readStringValue(body?.ttclid) ||
        readStringValue(acqCk.ttclid) ||
        readStringValue(lastTouch.ttclid) ||
        readStringValue(publicMetadata.ttclid) ||
        "",
    };
    const inferredPaidSource =
      attributionMetadata.gclid || attributionMetadata.gbraid || attributionMetadata.wbraid
        ? "google_ads"
        : attributionMetadata.msclkid
          ? "microsoft_ads"
          : attributionMetadata.fbclid
            ? "meta_ads"
            : attributionMetadata.ttclid
              ? "tiktok_ads"
              : "direct";
    const attributionSnapshot = {
      attribution_source:
        attributionMetadata.utm_source || inferredPaidSource,
      attribution_medium: attributionMetadata.utm_medium,
      attribution_campaign:
        attributionMetadata.utm_campaign || attributionMetadata.google_ads_campaign_id,
      attribution_gclid: attributionMetadata.gclid,
      attribution_gbraid: attributionMetadata.gbraid,
      attribution_wbraid: attributionMetadata.wbraid,
      attribution_fbclid: attributionMetadata.fbclid,
      attribution_msclkid: attributionMetadata.msclkid,
      attribution_ttclid: attributionMetadata.ttclid,
      entry_page:
        readStringValue(body?.entry_page) ||
        readStringValue(acqCk.entry_page) ||
        readStringValue(firstTouch.entryPage) ||
        readStringValue(publicMetadata.entryPage) ||
        "",
      referrer:
        readStringValue(body?.referrer) ||
        readStringValue(firstTouch.referrer) ||
        readStringValue(lastTouch.referrer) ||
        "",
      attribution_session_id:
        readStringValue(body?.attribution_session_id) || "",
    };

    const ga4ClientId = readStringValue(body?.ga4_client_id);
    const ga4SessionId = readStringValue(body?.ga4_session_id);
    const ga4CheckoutMeta: Record<string, string> = {
      ...(ga4ClientId ? { ga4_client_id: ga4ClientId } : {}),
      ...(ga4SessionId ? { ga4_session_id: ga4SessionId } : {}),
    };

    const session = await stripe.checkout.sessions.create({
      ...stripeCheckoutPaymentMethodParams(),
      customer_email: email,
      line_items: [
        {
          price: price.id,
          quantity: 1,
        },
      ],
      mode,
      success_url:
        `${getMobileReturnUrl(baseUrl, "success")}&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: getMobileReturnUrl(baseUrl, "cancel"),
      automatic_tax: { enabled: true },
      ...(checkoutDiscount.kind === "promotion"
        ? { discounts: [{ promotion_code: checkoutDiscount.promotionCode }] }
        : checkoutDiscount.kind === "none"
          ? {}
          : { discounts: [{ coupon: checkoutDiscount.couponId }] }),
      metadata: {
        user_id: userId,
        plan_name: toMetadataValue(product.name),
        referral_code: toMetadataValue(publicMetadata.referralCode),
        referral_discount_applied: referralDiscountApplied
          ? toMetadataValue(publicMetadata.referralDiscount || "referral")
          : "",
        partner_ref_discount_applied: partnerDiscountApplied
          ? "partner_referee"
          : "",
        partner_referral_code: partnerDiscountApplied
          ? toMetadataValue(publicMetadata.partnerReferralCode)
          : "",
        origin: "mobile_app",
        app_platform: appPlatform,
        ...(sitewideDiscountApplied
          ? { sitewide_discount_percent: String(SITEWIDE_PLAN_DISCOUNT_PERCENT) }
          : {}),
        ...ga4CheckoutMeta,
        ...attributionMetadata,
        ...attributionSnapshot,
      },
      ...(mode === "subscription"
        ? {
            subscription_data: {
              metadata: {
                user_id: userId,
                plan_name: toMetadataValue(product.name),
                referral_code: toMetadataValue(publicMetadata.referralCode),
                referral_discount_applied: referralDiscountApplied
                  ? toMetadataValue(publicMetadata.referralDiscount || "referral")
                  : "",
                partner_ref_discount_applied: partnerDiscountApplied
                  ? "partner_referee"
                  : "",
                partner_referral_code: partnerDiscountApplied
                  ? toMetadataValue(publicMetadata.partnerReferralCode)
                  : "",
                origin: "mobile_app",
        app_platform: appPlatform,
                ...ga4CheckoutMeta,
                ...attributionMetadata,
                ...attributionSnapshot,
              },
            },
          }
        : {}),
    });

    if (mode === "subscription" && typeof session.subscription === "string") {
      await stripe.subscriptions.update(session.subscription, {
        metadata: {
          user_id: userId,
          checkout_id: session.id,
          origin: "mobile_app",
        app_platform: appPlatform,
        },
      });
    }

    if (mobileAuthKind === "supabase") {
      const admin = getSupabaseAdmin();
      if (admin) {
        const supabaseTarget = supabaseAuthUserId ?? userId;
        const { data: existing } = await admin.auth.admin.getUserById(supabaseTarget);
        const app = (existing.user?.app_metadata ?? {}) as Record<string, unknown>;
        await admin.auth.admin.updateUserById(supabaseTarget, {
          app_metadata: {
            ...app,
            planCancelled: false,
          },
        });
      }
    } else {
      const client = await appUserAdmin();
      await client.users.updateUserMetadata(userId, {
        publicMetadata: {
          planCancelled: false,
        },
      });
    }

    return NextResponse.json({ url: session.url });
  } catch (error) {
    console.error("[mobile subscription checkout]", error);

    // Never send internal error text to the app; it is logged above.
    if (error instanceof Error && error.message === "Unauthorized") {
      return checkoutError("Please sign in to continue.", "unauthorized", 401);
    }
    return checkoutError("Failed to create checkout. Please try again.", "checkout_failed", 500);
  }
}
