import { NextResponse } from "next/server";
import Stripe from "stripe";
import documentsClient from "@/lib/appDocumentsClient";
import { CheckoutRepository } from "@/repositories/checkout.repo";
import { ReferralRewardRepository } from "@/repositories/referral-reward.repo";
import { ReferralRepository } from "@/repositories/referral.repo";
import { ReferralInvitationRepository } from "@/repositories/referral-invitation.repo";
import { appUserAdmin } from "@/lib/auth/server-auth";
import { ActivityLogger } from "@/lib/userActivity";
import { isPricingAbLayout } from "@/lib/pricingAbTest";
import { isHomeAbExperimentVariant } from "@/lib/homeAbTest";
import { getAccessTierKey } from "@/lib/pricing";
import { toSerializedPlan } from "@/lib/planSerialization";
import type { Plan } from "@/models/plans.model";
import { logger, captureException, trackAPICall } from "@/lib/sentry-logger";
import { cleanUtmValue } from "@/lib/adsPlaceholder";
import { findOrCreateWebUserByEmail } from "@/lib/guestCheckoutAuth";
import { persistStripeCustomerIdForUser } from "@/lib/resolveStripeCustomerId";
import { recordPartnerCommissionForSubscriber } from "@/lib/partner/recordPartnerCommissionForSubscriber";
import { handlePartnerProgramEvent } from "@/lib/partners/webhook";
import { isLikelySupabaseAuthUserId } from "@/lib/auth/supabase-mobile-user-bridge";
import { upsertUserProfilePlanFields } from "@/lib/users/userProfilesPg";
import { mirrorStripeSubscriptionRow } from "@/lib/stripe/mirrorStripeSubscription";
import {
  matchUsersCollectionByWebUserIds,
  supabaseAuthUserIdFieldsOnUserDoc,
} from "@/lib/users/userDocumentIdentity";
import { normalizeAppClientPlatform } from "@/lib/appClientPlatform";
import {
  sendGa4Events,
  type Ga4ItemParam,
} from "@/lib/ga4MeasurementProtocol";
import { buildSubscriptionRenewEvent } from "@/lib/ga4KpiServer";
import {
  META_EVENT,
  metaEventIdPurchase,
} from "@/lib/meta-constants";
import { sendMetaCapiEvents } from "@/lib/metaConversionsApi";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);

/** Stripe `MetadataParam` allows string | number | null — not `undefined`. */
function toStripeMetadataParam(
  record: Record<string, string | number | null | undefined>
): Stripe.MetadataParam {
  const out: Stripe.MetadataParam = {};
  for (const [key, value] of Object.entries(record)) {
    if (value === undefined) continue;
    out[key] = value;
  }
  return out;
}

/** Billing period end moved to subscription items in current Stripe API typings. */
function subscriptionCurrentPeriodEndUnix(sub: Stripe.Subscription): number | null {
  const end = sub.items?.data?.[0]?.current_period_end;
  return end != null ? end : null;
}

function appendUniqueString(list: unknown, value: string): string[] {
  const base = Array.isArray(list)
    ? list.filter((item): item is string => typeof item === "string")
    : [];
  if (base.includes(value)) {
    return base;
  }
  return [...base, value];
}

function readMetadataValue(
  metadata: Record<string, string | undefined> | null | undefined,
  key: string
): string | null {
  const value = metadata?.[key];
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Match browser-side `inferAttributionSource` in `gtm.ts` so GA4 Default Channel
 * Group / Primary Channel Group recognize `source` + `medium` on MP hits.
 * Values like `google_ads` + empty medium stay "Unassigned".
 */
function inferAttributionSource(
  metadata: Record<string, string | undefined> | null | undefined
): string {
  const utmSource = readMetadataValue(metadata, "utm_source");
  if (utmSource) return utmSource;

  const gclid = readMetadataValue(metadata, "gclid");
  const gbraid = readMetadataValue(metadata, "gbraid");
  const wbraid = readMetadataValue(metadata, "wbraid");
  if (gclid || gbraid || wbraid) return "google";
  if (readMetadataValue(metadata, "msclkid")) return "bing";
  if (readMetadataValue(metadata, "fbclid")) return "facebook";
  if (readMetadataValue(metadata, "ttclid")) return "tiktok";
  if (readMetadataValue(metadata, "referrer")) return "referral";
  return "(direct)";
}

function inferAttributionMedium(
  metadata: Record<string, string | undefined> | null | undefined
): string {
  const utmMedium = readMetadataValue(metadata, "utm_medium");
  if (utmMedium) return utmMedium;

  const gclid = readMetadataValue(metadata, "gclid");
  const gbraid = readMetadataValue(metadata, "gbraid");
  const wbraid = readMetadataValue(metadata, "wbraid");
  const msclkid = readMetadataValue(metadata, "msclkid");
  const fbclid = readMetadataValue(metadata, "fbclid");
  const ttclid = readMetadataValue(metadata, "ttclid");
  if (gclid || gbraid || wbraid || msclkid || fbclid || ttclid) return "cpc";
  if (readMetadataValue(metadata, "referrer")) return "referral";
  return "(none)";
}

function buildStripeGaClientId(args: {
  metadata?: Record<string, string | undefined> | null;
  customerId?: string | null;
  userId?: string | null;
  sessionId?: string | null;
  subscriptionId?: string | null;
}): string {
  const ga4ClientId = readMetadataValue(args.metadata ?? undefined, "ga4_client_id");
  if (ga4ClientId) return ga4ClientId;

  const metadataSessionId = readMetadataValue(
    args.metadata ?? undefined,
    "attribution_session_id"
  );
  return (
    metadataSessionId ||
    args.sessionId ||
    args.customerId ||
    args.subscriptionId ||
    args.userId ||
    "stripe_unknown_client"
  );
}

function readGa4SessionIdForMp(
  metadata: Record<string, string | undefined> | null | undefined
): string | undefined {
  const v = readMetadataValue(metadata, "ga4_session_id");
  return v ?? undefined;
}

/** GA4 `purchase.items` from Checkout Session (Measurement Protocol). */
function buildStripeCheckoutPurchaseItems(
  session: Stripe.Checkout.Session,
  metadata: Record<string, string | undefined>
): Ga4ItemParam[] {
  const value = (session.amount_total || 0) / 100;
  const planName =
    readMetadataValue(metadata, "plan_name") || "CELPIP Plan";
  const mockId = readMetadataValue(metadata, "mock_exam_id");
  const itemId =
    mockId ||
    readMetadataValue(metadata, "plan_name") ||
    (session.mode === "subscription" ? "subscription" : "checkout");
  return [
    {
      item_id: itemId,
      item_name: planName,
      price: value,
      quantity: 1,
      item_category: "Subscription",
    },
  ];
}

function buildStripeRenewalPurchaseItems(
  invoice: { amount_paid?: number | null },
  planName: string | null
): Ga4ItemParam[] {
  const value = (invoice.amount_paid || 0) / 100;
  const label = planName?.trim() || "Subscription renewal";
  const itemId = planName?.trim() || "subscription_renewal";
  return [
    {
      item_id: itemId.slice(0, 100),
      item_name: label.slice(0, 100),
      price: value,
      quantity: 1,
      item_category: "Subscription",
    },
  ];
}

function resolveRenewalPlanName(
  metadata: Record<string, string | undefined> | null | undefined,
  invoice: {
    lines?: { data?: Array<{ description?: string | null; price?: unknown }> };
  }
): string | null {
  const fromMeta = readMetadataValue(metadata, "plan_name");
  if (fromMeta) return fromMeta.slice(0, 100);
  const line = invoice?.lines?.data?.[0];
  const description =
    typeof line?.description === "string" ? line.description.trim() : "";
  if (description) return description.slice(0, 100);
  const price = line?.price;
  if (price && typeof price === "object") {
    const nickname =
      typeof (price as { nickname?: unknown }).nickname === "string"
        ? String((price as { nickname: string }).nickname).trim()
        : "";
    if (nickname) return nickname.slice(0, 100);
  }
  return null;
}

function resolveTermNumber(
  subscription: Stripe.Subscription | null | undefined,
  invoice: { lines?: { data?: Array<{ period?: { start?: number } }> } }
): number | undefined {
  const item = subscription?.items?.data?.[0];
  const price = item?.price;
  const recurring =
    price && typeof price !== "string" ? price.recurring : null;
  const startUnix = subscription?.start_date;
  const periodStart = invoice?.lines?.data?.[0]?.period?.start;
  if (!recurring?.interval || !startUnix || !periodStart) return undefined;

  const intervalCount = recurring.interval_count || 1;
  let periodsElapsed = 0;
  if (recurring.interval === "month") {
    const start = new Date(startUnix * 1000);
    const period = new Date(periodStart * 1000);
    periodsElapsed =
      (period.getUTCFullYear() - start.getUTCFullYear()) * 12 +
      (period.getUTCMonth() - start.getUTCMonth());
  } else if (recurring.interval === "year") {
    const start = new Date(startUnix * 1000);
    const period = new Date(periodStart * 1000);
    periodsElapsed = period.getUTCFullYear() - start.getUTCFullYear();
  } else if (recurring.interval === "week") {
    periodsElapsed = Math.round((periodStart - startUnix) / (7 * 86400));
  } else if (recurring.interval === "day") {
    periodsElapsed = Math.round((periodStart - startUnix) / 86400);
  } else {
    return undefined;
  }

  return Math.max(1, Math.round(periodsElapsed / intervalCount));
}

function readCheckoutCoupon(session: Stripe.Checkout.Session): string | undefined {
  const discounts = session.discounts;
  if (!Array.isArray(discounts) || !discounts[0]) return undefined;
  const discount = discounts[0] as {
    coupon?: string | { id?: string; name?: string };
    promotion_code?: string | { code?: string; id?: string };
  };
  if (typeof discount.coupon === "string" && discount.coupon.trim()) {
    return discount.coupon.trim();
  }
  if (discount.coupon && typeof discount.coupon === "object") {
    const id = discount.coupon.id || discount.coupon.name;
    if (id) return id;
  }
  if (typeof discount.promotion_code === "string" && discount.promotion_code.trim()) {
    return discount.promotion_code.trim();
  }
  if (discount.promotion_code && typeof discount.promotion_code === "object") {
    return discount.promotion_code.code || discount.promotion_code.id;
  }
  return undefined;
}

function subscriptionTermFromPlanName(planName?: string | null): string | undefined {
  if (!planName) return undefined;
  const n = planName.toLowerCase();
  if (n.includes("week")) return "week";
  if (n.includes("year") || n.includes("annual")) return "year";
  if (n.includes("quarter") || n.includes("3-month") || n.includes("3 month")) {
    return "quarter";
  }
  if (n.includes("month")) return "month";
  return undefined;
}

function monthlyMrrFromPrice(price: Stripe.Price | string | undefined): number | undefined {
  if (!price || typeof price === "string") return undefined;
  const amount = (price.unit_amount || 0) / 100;
  const recurring = price.recurring;
  if (!recurring?.interval || amount <= 0) return undefined;
  const count = recurring.interval_count || 1;
  if (recurring.interval === "month") return amount / count;
  if (recurring.interval === "year") return amount / (12 * count);
  if (recurring.interval === "week") return (amount * 52) / (12 * count);
  if (recurring.interval === "day") return (amount * 365) / (12 * count);
  return undefined;
}

function daysSinceUnix(unix?: number | null): number | undefined {
  if (!unix) return undefined;
  return Math.max(0, Math.ceil((Date.now() / 1000 - unix) / 86400));
}

/** Meta CAPI Purchase — mirrors GA4 MP purchase sends from this webhook. */
function sendMetaPurchaseEvent(args: {
  transactionId: string;
  value: number;
  currency: string;
  userId?: string | null;
  email?: string | null;
  metadata?: Record<string, string | undefined> | null;
  contentIds?: string[] | null;
  eventSourceUrl?: string | null;
}): void {
  const transactionId = args.transactionId?.trim();
  if (!transactionId) return;

  const metadata = args.metadata ?? undefined;
  void sendMetaCapiEvents({
    events: [
      {
        eventName: META_EVENT.PURCHASE,
        eventId: metaEventIdPurchase(transactionId),
        eventSourceUrl: args.eventSourceUrl || undefined,
        userData: {
          email: args.email,
          externalId: args.userId,
          fbp: readMetadataValue(metadata, "fbp"),
          fbc: readMetadataValue(metadata, "fbc"),
          fbclid:
            readMetadataValue(metadata, "fbclid") ||
            readMetadataValue(metadata, "attribution_fbclid"),
        },
        customData: {
          value: args.value,
          currency: args.currency,
          orderId: transactionId,
          contentIds: args.contentIds?.length ? args.contentIds : undefined,
          contentType: "product",
        },
      },
    ],
  });
}

function buildStripeGaAttributionParams(
  metadata: Record<string, string | undefined> | null | undefined
): Record<string, string> {
  const gclid = readMetadataValue(metadata, "gclid") || "";
  const gbraid = readMetadataValue(metadata, "gbraid") || "";
  const wbraid = readMetadataValue(metadata, "wbraid") || "";
  const fbclid = readMetadataValue(metadata, "fbclid") || "";
  const msclkid = readMetadataValue(metadata, "msclkid") || "";
  const ttclid = readMetadataValue(metadata, "ttclid") || "";
  // Older checkouts may hold a literal Ads placeholder ("{campaign_id}"); treat it as missing
  // so the Google Ads campaign id is used instead.
  const utmCampaignRaw = cleanUtmValue(readMetadataValue(metadata, "utm_campaign"));
  const googleAdsCampaignId = readMetadataValue(metadata, "google_ads_campaign_id");
  const attributionCampaign = cleanUtmValue(readMetadataValue(metadata, "attribution_campaign"));
  const effectiveCampaign =
    (utmCampaignRaw && utmCampaignRaw !== "(not set)" ? utmCampaignRaw : null) ||
    (attributionCampaign && attributionCampaign !== "(not set)" ? attributionCampaign : null) ||
    googleAdsCampaignId ||
    utmCampaignRaw ||
    "";
  const appPlatform = normalizeAppClientPlatform(
    readMetadataValue(metadata, "app_platform"),
  );
  const planDiscountAbRaw = readMetadataValue(metadata, "plan_discount_ab");
  const planDiscountAb =
    planDiscountAbRaw === "a" || planDiscountAbRaw === "b" ? planDiscountAbRaw : null;
  return {
    source: inferAttributionSource(metadata),
    medium: inferAttributionMedium(metadata),
    campaign: effectiveCampaign,
    utm_source: cleanUtmValue(readMetadataValue(metadata, "utm_source")) || "",
    utm_medium: cleanUtmValue(readMetadataValue(metadata, "utm_medium")) || "",
    utm_campaign: effectiveCampaign,
    utm_content: cleanUtmValue(readMetadataValue(metadata, "utm_content")) || "",
    utm_term: cleanUtmValue(readMetadataValue(metadata, "utm_term")) || "",
    // Keep raw IDs for internal parity, but register GA4 custom dimensions on attribution_* aliases.
    gclid,
    gbraid,
    wbraid,
    fbclid,
    msclkid,
    ttclid,
    attribution_gclid: gclid,
    attribution_gbraid: gbraid,
    attribution_wbraid: wbraid,
    attribution_fbclid: fbclid,
    attribution_msclkid: msclkid,
    attribution_ttclid: ttclid,
    attribution_session_id:
      readMetadataValue(metadata, "attribution_session_id") || "",
    purchase_page: readMetadataValue(metadata, "purchase_page") || "",
    entry_page: readMetadataValue(metadata, "entry_page") || "",
    ...(appPlatform ? { app_platform: appPlatform } : {}),
    // Price test arm from checkout, so GA4 purchases/renewals split by A/B.
    ...(planDiscountAb ? { plan_discount_ab: planDiscountAb } : {}),
  };
}

function hasAdminPlanOverride(metadata: Record<string, unknown> | null | undefined): boolean {
  return metadata?.planOverrideSource === "admin";
}

async function userHasAdminPlanOverride(userId: string): Promise<boolean> {
  try {
    const authAdmin = await appUserAdmin();
    const user = await authAdmin.users.getUser(userId);
    return hasAdminPlanOverride(
      (user.publicMetadata || {}) as Record<string, unknown>
    );
  } catch {
    return false;
  }
}

async function updateUserPublicMetadata(
  userId: string,
  newFields: Record<string, any>
) {
  try {
    const authAdmin = await appUserAdmin();
    const user = await authAdmin.users.getUser(userId);
    const currentMetadata = user.publicMetadata || {};
    const updatedMetadata = { ...currentMetadata, ...newFields };

    // Patch only the keys in this event. Re-sending the full publicMetadata
    // object can write a synthetic `plan: "free"` default from getUser and
    // overwrite a concurrent Plus grant.
    await authAdmin.users.updateUserMetadata(userId, {
      publicMetadata: newFields,
    });
    logger.info("Successfully updated metadata for user", {
      component: "stripe_webhook",
      action: "update_user_metadata",
      userId,
      metadata: { fields: Object.keys(newFields) },
    });

    // Keep `user_profiles` in sync (CMS + write-authoritative entitlements).
    try {
      await upsertUserProfilePlanFields(userId, {
        plan: typeof newFields.plan === "string" ? newFields.plan : undefined,
        planType:
          typeof newFields.planType === "string" ? newFields.planType : undefined,
        publicMetadata: updatedMetadata as Record<string, unknown>,
      });
    } catch (profileErr) {
      logger.error("Failed to sync metadata to user_profiles", {
        component: "stripe_webhook",
        action: "sync_user_profiles_failed",
        userId,
        metadata: { error: profileErr },
      });
    }

    // Sync to `users` collection
    try {
      const db = await documentsClient.db();
      const usersCollection = db.collection("users");

      const updateDoc: any = {
        publicMetadata: updatedMetadata,
        updatedAt: new Date()
      };

      if (newFields.plan) updateDoc.plan = newFields.plan;
      if (newFields.planType) updateDoc.planType = newFields.planType;
      if (newFields.purchaseAmount) updateDoc.purchaseAmount = newFields.purchaseAmount;
      if (newFields.purchaseCurrency) updateDoc.purchaseCurrency = newFields.purchaseCurrency;
      if (newFields.totalSpend) updateDoc.totalSpend = newFields.totalSpend;
      if (typeof updatedMetadata.partnerId === "string") {
        updateDoc.partnerId = updatedMetadata.partnerId;
      }
      if (typeof updatedMetadata.partnerReferralCode === "string") {
        updateDoc.partnerReferralCode = updatedMetadata.partnerReferralCode;
      }
      if (typeof updatedMetadata.partnerAttributedAt === "string") {
        updateDoc.partnerAttributedAt = updatedMetadata.partnerAttributedAt;
      }
      if (typeof updatedMetadata.partnerReferralPromotionId === "string") {
        updateDoc.partnerReferralPromotionId =
          updatedMetadata.partnerReferralPromotionId;
      }
      if (typeof updatedMetadata.partnerStripeDiscountCode === "string") {
        updateDoc.partnerStripeDiscountCode =
          updatedMetadata.partnerStripeDiscountCode;
      }
      if (typeof updatedMetadata.partnerRefereeDiscountPercent === "number") {
        updateDoc.partnerRefereeDiscountPercent =
          updatedMetadata.partnerRefereeDiscountPercent;
      }
      if (typeof updatedMetadata.partnerCommissionPercent === "number") {
        updateDoc.partnerCommissionPercent =
          updatedMetadata.partnerCommissionPercent;
      }
      if (typeof updatedMetadata.partnerReferralDiscountActive === "boolean") {
        updateDoc.partnerReferralDiscountActive =
          updatedMetadata.partnerReferralDiscountActive;
      }
      if (typeof updatedMetadata.partnerReferralDiscountUsed === "boolean") {
        updateDoc.partnerReferralDiscountUsed =
          updatedMetadata.partnerReferralDiscountUsed;
      }
      if (typeof updatedMetadata.partnerReferralDiscountExpiry === "string") {
        updateDoc.partnerReferralDiscountExpiry =
          updatedMetadata.partnerReferralDiscountExpiry;
      }
      if (newFields.hasEverPurchased !== undefined) {
        updateDoc.hasEverPurchased = newFields.hasEverPurchased;
      }

      await usersCollection.updateOne(
        matchUsersCollectionByWebUserIds(userId),
        {
          $set: updateDoc,
          $setOnInsert: {
            createdAt: new Date(),
            ...(isLikelySupabaseAuthUserId(userId)
              ? supabaseAuthUserIdFieldsOnUserDoc(userId)
              : { clerkUserId: userId }),
          },
        },
        { upsert: true } // Upsert just in case, though user should exist
      );

      await recordPartnerCommissionForSubscriber(userId);
    } catch (dbErr) {
      logger.error(" Failed to sync metadata to user document store", {
        component: "stripe_webhook",
        action: "sync_metadata_failed",
        userId,
        metadata: { error: dbErr },
      });
    }

  } catch (error) {
    captureException(error, {
      component: "stripe_webhook",
      action: "update_metadata_error",
      userId,
    });
  }
}

async function handleReferralRewards(
  session: Stripe.Checkout.Session,
  metadata: any
) {
  try {
    const authAdmin = await appUserAdmin();
    const metaUserId = metadata?.user_id as string | undefined;
    let userIdToUse: string | undefined = metaUserId;

    let user;
    let userMetadata: any = {};

    try {
      if (userIdToUse) {
        user = await authAdmin.users.getUser(userIdToUse);
      } else {
        throw new Error("No user_id in metadata");
      }
      userMetadata = user.publicMetadata as any;
      // 🚧 Guard: if referral already consumed or inactive, skip rewarding
      if (
        userMetadata?.referralActive === false ||
        userMetadata?.referralDiscountActive === false ||
        userMetadata?.referralDiscountUsed === true ||
        userMetadata?.referralCodeUsed === true
      ) {
        return;
      }
    } catch (error) {
      const inviteeEmail =
        (session as any)?.customer_details?.email ||
        (session as any)?.customer_email;
      if (inviteeEmail) {
        try {
          const users = await authAdmin.users.getUserList({
            emailAddress: [String(inviteeEmail).trim().toLowerCase()],
          });
          if (users?.data?.length) {
            user = users.data[0];
            userIdToUse = user.id;
            userMetadata = user.publicMetadata as any;
            // 🚧 Guard: if referral already consumed or inactive, skip rewarding
            if (
              userMetadata?.referralActive === false ||
              userMetadata?.referralDiscountActive === false ||
              userMetadata?.referralDiscountUsed === true ||
              userMetadata?.referralCodeUsed === true
            ) {
              return;
            }
          } else {
            console.warn(`❌ No auth user found by email ${inviteeEmail}`);
            return;
          }
        } catch (err) {
          console.error("Error resolving user by email:", err);
          return;
        }
      } else {
        return;
      }
    }

    const referralCode = userMetadata?.referralCode || metadata?.referral_code;

    if (!referralCode) {
      return;
    }

    // Find the referrer
    const referralRepo = new ReferralRepository(documentsClient);
    await referralRepo.ensureIndexes();

    const referrer = await referralRepo.findOneByCode(referralCode);

    if (!referrer) {
      return;
    }

    // Calculate reward amount (20% of purchase)
    const amountTotal = session.amount_total || 0;
    const rewardAmount = (amountTotal / 100) * 0.2; // Convert from cents and apply 20%

    if (rewardAmount < 0.01) {
      return;
    }

    const rewardRepo = new ReferralRewardRepository(documentsClient);
    await rewardRepo.ensureIndexes();

    try {
      await rewardRepo.createReward({
        inviterId: referrer.userId,
        inviteeId: userIdToUse as string,
        referralCode,
        amount: rewardAmount,
        status: "confirmed",
        checkoutId: session.id,
        planPurchased: metadata.plan_name || "plus",
        purchaseAmount: amountTotal / 100,
        purchaseDate: new Date(),
      });

      // Update referrer's metadata with reward information
      const referrerUser = await authAdmin.users.getUser(referrer.userId);
      const currentMetadata = referrerUser.publicMetadata || {};
      const currentTotalRewards = (currentMetadata as any)?.totalRewards || 0;
      const newTotalRewards = currentTotalRewards + rewardAmount;

      const invitationRepo = new ReferralInvitationRepository(documentsClient);
      await invitationRepo.ensureIndexes();

      const invitation = await invitationRepo.findInvitationByCodeAndInvitee(
        referralCode,
        userIdToUse as string
      );
      if (invitation) {
        await invitationRepo.updateInvitationStatus(
          invitation._id!.toString(),
          "completed"
        );
      }

      const totalInvitees = await invitationRepo.getTotalInvitations(
        referrer.userId
      );
      const totalSuccessfulPurchases = await rewardRepo.getInviteeCount(
        referrer.userId
      );
      let rewardLevel = 1;
      if (totalSuccessfulPurchases >= 10) rewardLevel = 3;
      else if (totalSuccessfulPurchases >= 5) rewardLevel = 2;

      await authAdmin.users.updateUserMetadata(referrer.userId, {
        publicMetadata: {
          ...currentMetadata,
          hasPendingRewards: true,
          lastReferralDate: new Date().toISOString(),
          totalRewards: newTotalRewards,
          totalInvitees: totalInvitees,
          rewardLevel: rewardLevel,
          lastRewardAmount: rewardAmount,
          lastRewardDate: new Date().toISOString(),
        },
      });
    } catch (dbError) {
      console.error(`❌ Failed to create referral reward:`, dbError);
      throw dbError; // Re-throw to be caught by outer try-catch
    }

    try {
      const freshUser = await authAdmin.users.getUser(userIdToUse as string);
      const freshMeta = freshUser.publicMetadata as any;
      const promotionCodeId =
        freshMeta?.referralPromotionId || freshMeta?.promotionCodeId;

      try {
        // Determine if this was a referral discount or NEW discount
        const isReferralDiscount = freshMeta?.referralPromotionId;
        const isNewDiscount =
          freshMeta?.promotionCodeId && !freshMeta?.referralPromotionId;

        const updateData: any = {
          ...freshMeta,
          // Clear all discount identifiers to avoid accidental future matches
          referralCode: null,
          referralPromotionId: null,
          promotionCodeId: null,
          couponId: null,
          couponCode: null,
        };

        if (isReferralDiscount) {
          // This was a referral discount
          updateData.referralDiscountUsed = true;
          updateData.referralDiscountUsedAt = new Date().toISOString();
          updateData.referralDiscountActive = false;
          updateData.referralActive = false;
          updateData.referralCodeUsed = true;
        } else if (isNewDiscount) {
          // This was a NEW discount
          updateData.newDiscountUsed = true;
          updateData.newDiscountUsedAt = new Date().toISOString();
        }

        await authAdmin.users.updateUserMetadata(userIdToUse as string, {
          publicMetadata: updateData,
        });
      } catch (error) {
      }

      if (promotionCodeId) {
        try {
          await stripe.promotionCodes.update(promotionCodeId, {
            active: false,
          });
        } catch (error) {
          console.error(
            "Error deactivating promotion code:",
            promotionCodeId,
            error
          );
        }
      }
    } catch (err) {
      console.error(
        "Failed to refresh invitee metadata before deactivating promotion code:",
        err
      );
    }
  } catch (error) {
    console.error("Error handling referral rewards:", error);
  }
}

export async function POST(req: Request) {
  try {
    // Read the raw request body as bytes (do NOT use req.json() / req.text() here)
    const rawBody = await req.arrayBuffer();
    const payload = Buffer.from(rawBody);
    const sig = req.headers.get("stripe-signature");
    let event: Stripe.Event;

    try {
      const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

      if (!webhookSecret) {
        logger.error("STRIPE_WEBHOOK_SECRET not found in environment", {
          component: "stripe_webhook",
          action: "webhook_secret_missing",
        });
        return NextResponse.json(
          { error: "Webhook secret not configured" },
          { status: 500 }
        );
      }

      if (!sig) {
        logger.error("Missing stripe-signature header", {
          component: "stripe_webhook",
          action: "missing_signature",
        });
        return NextResponse.json(
          { error: "Missing signature" },
          { status: 400 }
        );
      }

      event = stripe.webhooks.constructEvent(payload, sig, webhookSecret);
    } catch (err) {
      captureException(err, {
        component: "stripe_webhook",
        action: "signature_verification_failed",
      });
      return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
    }

    const authAdmin = await appUserAdmin();

    // Partner Program v1: attribution, commissions, reversals (never throws).
    await handlePartnerProgramEvent(event);

    if (event.type === "checkout.session.async_payment_failed") {
      const session = event.data.object as Stripe.Checkout.Session;
      logger.warn("Checkout async payment failed; no access granted", {
        component: "stripe_webhook",
        action: "checkout_async_payment_failed",
        metadata: {
          sessionId: session.id,
          userId: session.metadata?.user_id,
          paymentStatus: session.payment_status,
        },
      });
      return NextResponse.json({ received: true });
    }

    // Delayed payment methods (e.g. UPI) complete the session as `unpaid` and settle later
    // with `checkout.session.async_payment_succeeded`; fulfil only once the money is in.
    if (
      event.type === "checkout.session.completed" ||
      event.type === "checkout.session.async_payment_succeeded"
    ) {
      const session = event.data.object as Stripe.Checkout.Session;
      if (session.payment_status === "unpaid") {
        logger.info("Checkout completed with payment pending; waiting for async result", {
          component: "stripe_webhook",
          action: "checkout_payment_pending",
          metadata: { sessionId: session.id, eventType: event.type },
        });
        return NextResponse.json({ received: true });
      }
      let metadata: Record<string, string | undefined> = {
        ...(session.metadata as Record<string, string | undefined>),
      };
      let subscriptionMetadata = metadata;

      if (metadata.guest_checkout === "true") {
        const payEmail =
          session.customer_details?.email?.trim().toLowerCase() ||
          (typeof session.customer_email === "string"
            ? session.customer_email.trim().toLowerCase()
            : undefined);
        if (!payEmail) {
          logger.error("Guest checkout completed without email", {
            component: "stripe_webhook",
            action: "guest_checkout_missing_email",
            metadata: { sessionId: session.id },
          });
          return NextResponse.json({ received: true });
        }
        try {
          const userId = await findOrCreateWebUserByEmail(payEmail);
          metadata = { ...metadata, user_id: userId };
          subscriptionMetadata = metadata;
          if (session.subscription) {
            const sub = await stripe.subscriptions.retrieve(session.subscription as string);
            await stripe.subscriptions.update(session.subscription as string, {
              metadata: {
                ...sub.metadata,
                user_id: userId,
                checkout_id: session.id,
              },
            });
          }
        } catch (guestErr) {
          captureException(guestErr, {
            component: "stripe_webhook",
            action: "guest_checkout_provision_user",
            metadata: { sessionId: session.id },
          });
          return NextResponse.json({ received: true });
        }
      }

      logger.info("Processing checkout.session.completed event", {
        component: "stripe_webhook",
        action: "checkout_completed",
        metadata: {
          sessionId: session.id,
          metadata,
        },
      });

      if (
        metadata?.user_id &&
        typeof session.customer === "string" &&
        session.customer
      ) {
        await persistStripeCustomerIdForUser(metadata.user_id, session.customer);
      }

      if (metadata?.user_id) {
        // Get user metadata to check for any existing discounts
        const user = await authAdmin.users.getUser(metadata.user_id);
        const userMetadata = user.publicMetadata as any;
        const isMockExamPurchase = metadata.purchase_type === "mock_exam";
        const purchasedMockExamId = metadata.mock_exam_id;

        let planRenewsAt: string | null | undefined;
        if (session.subscription) {
          const subscriptionForPeriod = await stripe.subscriptions.retrieve(
            session.subscription as string
          );
          const periodEnd = subscriptionCurrentPeriodEndUnix(subscriptionForPeriod);
          if (periodEnd) {
            planRenewsAt = new Date(periodEnd * 1000).toISOString();
          }
        }

        // Check if user has any discount fields that need to be cleared (subscription path)
        const hasDiscountFields =
          userMetadata?.referralCode ||
          userMetadata?.referralPromotionId ||
          userMetadata?.promotionCodeId ||
          userMetadata?.couponId ||
          userMetadata?.couponCode ||
          userMetadata?.partnerReferralPromotionId;

        const partnerPromoToDeactivate =
          typeof userMetadata?.partnerReferralPromotionId === "string"
            ? userMetadata.partnerReferralPromotionId
            : null;

        if (isMockExamPurchase && purchasedMockExamId) {
          await updateUserPublicMetadata(metadata.user_id, {
            planCancelled: false,
            hasEverPurchased: true,
            purchaseDate: new Date().toISOString(),
            purchaseAmount: (session.amount_total || 0) / 100,
            purchaseCurrency: (session.currency || "cad").toUpperCase(),
            totalSpend:
              ((userMetadata.totalSpend as number) || 0) +
              ((session.amount_total || 0) / 100),
            purchasedMockExamIds: appendUniqueString(
              userMetadata.purchasedMockExamIds,
              purchasedMockExamId
            ),
            lastMockExamPurchaseId: purchasedMockExamId,
            lastMockExamPurchaseAt: new Date().toISOString(),
            ...(planRenewsAt ? { planRenewsAt, planExpiresAt: null } : {}),
          });
        } else if (hasDiscountFields) {
          // Clear all discount fields after any successful purchase
          await updateUserPublicMetadata(metadata.user_id, {
            planCancelled: false,
            // Clear all discount identifiers to prevent future discounts
            referralCode: null,
            referralPromotionId: null,
            promotionCodeId: null,
            couponId: null,
            couponCode: null,
            partnerReferralPromotionId: null,
            partnerStripeDiscountCode: null,
            partnerReferralDiscountActive: false,
            partnerReferralDiscountUsed: true,
            // Mark that user has made a purchase (no more discounts)
            hasEverPurchased: true,
            purchaseDate: new Date().toISOString(),
            plan: "plus",
            planType: metadata.plan_name,
            planOverrideSource: null,
            planOverrideAt: null,
            purchaseAmount: (session.amount_total || 0) / 100,
            purchaseCurrency: (session.currency || "cad").toUpperCase(),
            totalSpend: ((userMetadata.totalSpend as number) || 0) + ((session.amount_total || 0) / 100),
            ...(planRenewsAt ? { planRenewsAt, planExpiresAt: null } : {}),
          });
          if (partnerPromoToDeactivate) {
            try {
              await stripe.promotionCodes.update(partnerPromoToDeactivate, {
                active: false,
              });
            } catch (promoErr) {
              console.error(
                "Error deactivating partner referee promotion:",
                partnerPromoToDeactivate,
                promoErr
              );
            }
          }
          logger.info(
            "Cleared all discount fields for user after purchase",
            {
              component: "stripe_webhook",
              action: "clear_discount_fields",
              userId: metadata.user_id,
            }
          );
        } else {
          await updateUserPublicMetadata(metadata.user_id, {
            planCancelled: false,
            planExpiresAt: null,
            hasEverPurchased: true,
            purchaseDate: new Date().toISOString(),
            plan: "plus",
            planType: metadata.plan_name,
            planOverrideSource: null,
            planOverrideAt: null,
            purchaseAmount: (session.amount_total || 0) / 100,
            purchaseCurrency: (session.currency || "cad").toUpperCase(),
            totalSpend: ((userMetadata.totalSpend as number) || 0) + ((session.amount_total || 0) / 100),
            ...(planRenewsAt ? { planRenewsAt } : {}),
          });
        }
      }

      if (session.subscription && metadata?.user_id) {
        const subscription = await stripe.subscriptions.retrieve(
          session.subscription as string
        );
        subscriptionMetadata = {
          ...subscription.metadata,
          user_id: metadata.user_id,
          checkout_id: session.id,
        };

        if (subscription.status !== "canceled") {
          await stripe.subscriptions.update(session.subscription as string, {
            metadata: toStripeMetadataParam(subscriptionMetadata),
          });
        } else {
          console.warn(
            `Cannot update metadata: subscription ${subscription.id} is canceled.`
          );
        }
      }

      try {
        await handleReferralRewards(session, metadata);
      } catch (error) {
        captureException(error, {
          component: "stripe_webhook",
          action: "referral_rewards_error",
          metadata: { sessionId: session.id },
        });
      }

      if (metadata?.user_id && session.status === "complete") {
        try {
          const checkoutRepo = new CheckoutRepository(documentsClient);
          const existing = await checkoutRepo.findCheckoutBySessionId(session.id);
          if (!existing) {
            await checkoutRepo.createCheckout({
              userId: metadata.user_id,
              checkoutId: session.id,
              createdAt: new Date(),
              status: session.status?.toString() ?? "complete",
              lineItems: null,
            });
          }
        } catch (checkoutErr) {
          logger.error("Failed to persist checkout from webhook", {
            component: "stripe_webhook",
            action: "checkout_repo_insert",
            metadata: { sessionId: session.id, error: checkoutErr },
          });
        }
      }

      // Log payment successful
      if (metadata?.user_id) {
        try {
          await ActivityLogger.paymentSuccessful(
            session.amount_total || 0,
            session.currency || "usd",
            {
              sessionId: session.id,
              subscriptionId: session.subscription,
              customerId: session.customer,
            }
          );
        } catch (logErr) {
          console.error("Payment activity logging failed:", logErr);
        }

      }

      // GA4 standard `purchase` (Measurement Protocol) — source of truth when
      // the success page / GTM never runs (ad blockers, tab closed, etc.).
      const checkoutPlanName = readMetadataValue(metadata, "plan_name");
      void sendGa4Events({
        clientId: buildStripeGaClientId({
          metadata,
          customerId:
            typeof session.customer === "string" ? session.customer : null,
          userId: metadata?.user_id || null,
          sessionId: session.id,
          subscriptionId:
            typeof session.subscription === "string"
              ? session.subscription
              : null,
        }),
        userId: metadata?.user_id || undefined,
        gaSessionId: readGa4SessionIdForMp(metadata),
        events: [
          {
            name: "purchase",
            params: {
              transaction_id: session.id,
              value: (session.amount_total || 0) / 100,
              currency: (session.currency || "cad").toUpperCase(),
              purchase_type: metadata?.purchase_type || "first_purchase",
              billing_mode:
                session.mode === "subscription" ? "subscription" : "one_time",
              coupon: readCheckoutCoupon(session),
              subscription_term:
                subscriptionTermFromPlanName(checkoutPlanName) ||
                (session.mode === "subscription" ? "month" : undefined),
              is_trial_conversion: false,
              ...(checkoutPlanName ? { plan_name: checkoutPlanName } : {}),
              items: buildStripeCheckoutPurchaseItems(session, metadata),
              ...buildStripeGaAttributionParams(metadata),
            },
          },
        ],
      });
      sendMetaPurchaseEvent({
        transactionId: session.id,
        value: (session.amount_total || 0) / 100,
        currency: (session.currency || "usd").toUpperCase(),
        userId: metadata?.user_id || null,
        email:
          session.customer_details?.email ||
          (typeof session.customer_email === "string"
            ? session.customer_email
            : null),
        metadata,
        contentIds: checkoutPlanName ? [checkoutPlanName] : null,
      });

      const pricingAbRaw = metadata?.pricing_ab_layout;
      if (
        typeof pricingAbRaw === "string" &&
        isPricingAbLayout(pricingAbRaw) &&
        metadata?.user_id
      ) {
        try {
          const db = await documentsClient.db();
          await db.collection("pricing_ab_events").insertOne({
            eventType: "purchase",
            layout: pricingAbRaw,
            userId: metadata.user_id,
            sessionId: session.id,
            amountTotal: session.amount_total ?? null,
            planName: typeof metadata.plan_name === "string" ? metadata.plan_name : null,
            purchasePage:
              typeof metadata.purchase_page === "string" ? metadata.purchase_page : null,
            createdAt: new Date(),
          });
        } catch (abErr) {
          console.error("pricing_ab purchase log failed:", abErr);
        }
      }

      const homeAbRaw = metadata?.home_ab_variant;
      if (
        typeof homeAbRaw === "string" &&
        isHomeAbExperimentVariant(homeAbRaw) &&
        metadata?.user_id
      ) {
        try {
          const db = await documentsClient.db();
          await db.collection("home_ab_events").insertOne({
            eventType: "purchase",
            variant: homeAbRaw,
            userId: metadata.user_id,
            sessionId: session.id,
            amountTotal: session.amount_total ?? null,
            planName: typeof metadata.plan_name === "string" ? metadata.plan_name : null,
            purchasePage:
              typeof metadata.purchase_page === "string" ? metadata.purchase_page : null,
            createdAt: new Date(),
          });
        } catch (abErr) {
          console.error("home_ab purchase log failed:", abErr);
        }
      }

      return NextResponse.json({ received: true });
    }

    if (event.type === "checkout.session.expired") {
      const session = event.data.object as Stripe.Checkout.Session;
      const metadata = session.metadata;

      logger.info("Processing checkout.session.expired event", {
        component: "stripe_webhook",
        action: "checkout_expired",
        metadata: {
          sessionId: session.id,
          userId: metadata?.user_id || null,
        },
      });

      try {
        const checkoutRepo = new CheckoutRepository(documentsClient);
        await checkoutRepo.updateStatus(session.id, "expired");
      } catch (repoErr) {
        console.error("Failed to update expired checkout status:", repoErr);
      }

      return NextResponse.json({ received: true });
    }

    if (event.type === "customer.subscription.created") {
      const subscription = event.data.object as Stripe.Subscription;
      const metadata = subscription.metadata;
      void mirrorStripeSubscriptionRow(subscription).catch((err) => {
        console.warn("Failed to mirror subscription.created", err);
      });
      if (metadata?.user_id) {
        await updateUserPublicMetadata(metadata.user_id, {
          planCancelled: false,
        });

        // Log subscription created
        try {
          await ActivityLogger.subscriptionCreated(
            subscription.items.data[0]?.price?.id || "unknown",
            {
              subscriptionId: subscription.id,
              customerId: subscription.customer,
              status: subscription.status,
            }
          );
        } catch (logErr) {
          console.error("Subscription activity logging failed:", logErr);
        }
      }
      return NextResponse.json({ received: true });
    }

    if (event.type === "customer.subscription.updated") {
      const subscription = event.data.object as Stripe.Subscription;
      const metadata = subscription.metadata;
      void mirrorStripeSubscriptionRow(subscription).catch((err) => {
        console.warn("Failed to mirror subscription.updated", err);
      });
      if (subscription.cancel_at_period_end) {
        if (metadata?.user_id) {
          if (await userHasAdminPlanOverride(metadata.user_id)) {
            logger.info(
              "Skipping plan cancel metadata — admin entitlement override active",
              {
                component: "stripe_webhook",
                action: "skip_admin_plan_override",
                userId: metadata.user_id,
              }
            );
            return NextResponse.json({ received: true });
          }
          const periodEnd = subscriptionCurrentPeriodEndUnix(subscription);
          await updateUserPublicMetadata(metadata.user_id, {
            planCancelled: true,
            planExpiresAt: periodEnd ? new Date(periodEnd * 1000).toISOString() : null,
            planRenewsAt: null,
          });
        }
        return NextResponse.json({ received: true });
      }

      if (
        metadata?.user_id &&
        (subscription.status === "active" ||
          subscription.status === "trialing")
      ) {
        try {
          if (await userHasAdminPlanOverride(metadata.user_id)) {
            logger.info(
              "Skipping plan sync — admin entitlement override active",
              {
                component: "stripe_webhook",
                action: "skip_admin_plan_override",
                userId: metadata.user_id,
              }
            );
            return NextResponse.json({ received: true });
          }

          const item = subscription.items.data[0];
          const priceRaw = item?.price;
          const priceId =
            typeof priceRaw === "string"
              ? priceRaw
              : priceRaw && typeof priceRaw === "object" && "id" in priceRaw
                ? (priceRaw as Stripe.Price).id
                : null;

          if (priceId) {
            const db = await documentsClient.db();
            const planDoc = await db.collection("plans").findOne({
              isActive: true,
              stripePriceId: priceId,
            });

            let plan: string | null = null;
            let planType: string | undefined;

            if (planDoc) {
              const planEntity = planDoc as unknown as Plan;
              const serialized = toSerializedPlan(planEntity);
              const tier = getAccessTierKey(serialized);
              planType = planEntity.title;
              if (tier === "premiumPlus" || tier === "premium") plan = "plus";
            }

            if (
              !plan &&
              typeof metadata.plan_name === "string" &&
              metadata.plan_name.trim()
            ) {
              planType = metadata.plan_name;
              plan = "plus";
            }

            if (plan) {
              await updateUserPublicMetadata(metadata.user_id, {
                plan,
                planType: planType ?? metadata.plan_name,
                planCancelled: false,
                planExpiresAt: null,
              });
            }
          }
        } catch (syncErr) {
          logger.error("subscription.updated: plan metadata sync failed", {
            component: "stripe_webhook",
            action: "subscription_updated_plan_sync",
            metadata: { error: syncErr },
          });
        }
      }

      return NextResponse.json({ received: true });
    }

    const checkoutRepo = new CheckoutRepository(documentsClient);
    if (event.type === "invoice.payment_failed") {
      const invoice = event.data.object as any;
      const rawSubscription = invoice.subscription;
      const subscriptionId =
        typeof rawSubscription === "string"
          ? rawSubscription
          : rawSubscription?.id || null;

      if (subscriptionId) {
        try {
          const db = await documentsClient.db();
          await db.collection("stripe_subscriptions").updateOne(
            { stripeId: subscriptionId },
            {
              $set: {
                dunningStatus: "payment_failed",
                lastPaymentFailedAt: new Date(),
                updatedAt: new Date(),
              },
            }
          );
        } catch (err) {
          console.warn("Failed to update dunning snapshot in stripe_subscriptions", err);
        }

        try {
          const subscription = await stripe.subscriptions.retrieve(subscriptionId);
          await stripe.subscriptions.update(subscriptionId, {
            metadata: {
              ...subscription.metadata,
              last_payment_failed_at_unix: `${Math.floor(Date.now() / 1000)}`,
            },
          });

          const subscriptionMetadata =
            (subscription.metadata as Record<string, string | undefined>) || {};
          void sendGa4Events({
            clientId: buildStripeGaClientId({
              metadata: subscriptionMetadata,
              customerId:
                typeof subscription.customer === "string"
                  ? subscription.customer
                  : null,
              userId: subscriptionMetadata.user_id || null,
              sessionId: subscriptionId,
              subscriptionId: subscription.id,
            }),
            userId: subscriptionMetadata.user_id || undefined,
            gaSessionId: readGa4SessionIdForMp(subscriptionMetadata),
            events: [
              {
                name: "payment_failed",
                params: {
                  error_code: invoice?.last_finalization_error?.code || "invoice_payment_failed",
                  decline_reason:
                    invoice?.last_finalization_error?.message ||
                    invoice?.billing_reason ||
                    "payment_failed",
                  payment_type: "subscription",
                  value:
                    typeof invoice?.amount_due === "number"
                      ? invoice.amount_due / 100
                      : undefined,
                  subscription_id: subscription.id,
                  ...buildStripeGaAttributionParams(subscriptionMetadata),
                },
              },
            ],
          });
        } catch (err) {
          console.warn("Failed to persist dunning metadata to Stripe subscription", err);
        }
      }

      return NextResponse.json({ received: true });
    }

    if (event.type === "invoice.payment_succeeded") {
      const invoice = event.data.object as any;
      const invoiceId = invoice?.id as string;

      const rawSubscription = invoice.subscription;
      let subscriptionId: string | null = null;
      if (typeof rawSubscription === "string") {
        subscriptionId = rawSubscription;
      } else if (
        rawSubscription &&
        typeof rawSubscription === "object" &&
        "id" in rawSubscription
      ) {
        subscriptionId = rawSubscription?.id;
      }
      let subscription: Stripe.Subscription | null = null;
      let subscriptionMetadata: Record<string, string | undefined> | null = null;
      if (subscriptionId) {
        try {
          subscription = await stripe.subscriptions.retrieve(subscriptionId);
          subscriptionMetadata = subscription.metadata as Record<
            string,
            string | undefined
          >;
        } catch {
          subscription = null;
          subscriptionMetadata = null;
        }
      }
      const billingReason =
        typeof invoice?.billing_reason === "string" ? invoice.billing_reason : "";
      const invoicePurchaseType =
        billingReason === "subscription_cycle"
          ? "subscription_renewal"
          : "first_purchase";

      let sessionId: string | null = null;
      const paymentIntentId = invoice?.payment_intent as string | undefined;
      if (paymentIntentId) {
        const list = await stripe.checkout.sessions.list({
          payment_intent: paymentIntentId,
          limit: 1,
        });
        if (list.data.length) {
          sessionId = list?.data[0]?.id;
        }
      }

      if (!sessionId && subscriptionId) {
        const sessionsBySub = await stripe.checkout.sessions.list({
          subscription: subscriptionId,
          limit: 1,
        });
        if (sessionsBySub.data.length) {
          sessionId = sessionsBySub?.data[0]?.id;
        }
      }

      if (!sessionId) {
        const email = invoice.customer_email?.trim().toLowerCase();
        if (email) {
          try {
            const users: any = await authAdmin.users.getUserList({
              emailAddress: [email],
            });
            if (users?.data?.length) {
              const user = users.data[0];
              const lastCheckout = await checkoutRepo.findLastByUserId(user.id);
              if (lastCheckout) {
                await checkoutRepo.updateCreatedAtBySessionId(
                  String(lastCheckout.checkoutId),
                  new Date(
                    Number((invoice?.lines?.data[0]?.period as { start?: unknown } | undefined)?.start ?? 0) *
                      1000
                  )
                );
                await checkoutRepo.updateStatus(
                  String(lastCheckout.checkoutId),
                  "complete"
                );

                try {
                  const session = await stripe.checkout.sessions.retrieve(
                    String(lastCheckout.checkoutId)
                  );
                  if (session) {
                    await handleReferralRewards(session, session.metadata);
                  }
                } catch (err) {
                  console.error(
                    "Failed to process referral rewards from invoice branch:",
                    err
                  );
                }

                // Subscription renewals: `purchase` here only. Initial checkout
                // is counted from `checkout.session.completed` (avoid duplicate).
                if (invoicePurchaseType === "subscription_renewal") {
                  const renewalPlanName = resolveRenewalPlanName(
                    subscriptionMetadata ?? undefined,
                    invoice
                  );
                  void sendGa4Events({
                    clientId: buildStripeGaClientId({
                      metadata: subscriptionMetadata,
                      customerId:
                        typeof invoice?.customer === "string"
                          ? invoice.customer
                          : null,
                      userId: user.id,
                      sessionId: String(lastCheckout.checkoutId),
                      subscriptionId,
                    }),
                    userId: user.id,
                    gaSessionId: readGa4SessionIdForMp(subscriptionMetadata),
                    events: [
                      {
                        name: "purchase",
                        params: {
                          transaction_id: invoiceId || lastCheckout.checkoutId,
                          invoice_id: invoiceId || "",
                          subscription_id: subscriptionId || "",
                          purchase_type: "subscription_renewal",
                          value: (invoice?.amount_paid || 0) / 100,
                          currency: (invoice?.currency || "usd").toUpperCase(),
                          billing_reason: billingReason,
                          ...(renewalPlanName ? { plan_name: renewalPlanName } : {}),
                          items: buildStripeRenewalPurchaseItems(
                            invoice,
                            renewalPlanName
                          ),
                          ...buildStripeGaAttributionParams(subscriptionMetadata),
                        },
                      },
                      buildSubscriptionRenewEvent({
                        plan: renewalPlanName || undefined,
                        value: (invoice?.amount_paid || 0) / 100,
                        currency: (invoice?.currency || "usd").toUpperCase(),
                        subscriptionId: subscriptionId || undefined,
                        termNumber: resolveTermNumber(subscription, invoice),
                        extra: buildStripeGaAttributionParams(subscriptionMetadata),
                      }),
                    ],
                  });
                  sendMetaPurchaseEvent({
                    transactionId: String(invoiceId || lastCheckout.checkoutId),
                    value: (invoice?.amount_paid || 0) / 100,
                    currency: (invoice?.currency || "usd").toUpperCase(),
                    userId: user.id,
                    email: invoice?.customer_email || null,
                    metadata: subscriptionMetadata,
                    contentIds: renewalPlanName ? [renewalPlanName] : null,
                  });
                }

                return NextResponse.json({ received: true });
              }
            }
          } catch (err) {
            console.error("Error finding user by email:", err);
          }
        }
        console.warn(
          `No checkout session or user found for invoice ${invoiceId}, skipping repository update`
        );
        if (invoicePurchaseType === "subscription_renewal") {
          const renewalPlanName = resolveRenewalPlanName(
            subscriptionMetadata ?? undefined,
            invoice
          );
          void sendGa4Events({
            clientId: buildStripeGaClientId({
              metadata: subscriptionMetadata,
              customerId:
                typeof invoice?.customer === "string" ? invoice.customer : null,
              userId: null,
              sessionId: null,
              subscriptionId,
            }),
            gaSessionId: readGa4SessionIdForMp(subscriptionMetadata),
            events: [
              {
                name: "purchase",
                params: {
                  transaction_id: invoiceId || "",
                  invoice_id: invoiceId || "",
                  subscription_id: subscriptionId || "",
                  purchase_type: "subscription_renewal",
                  value: (invoice?.amount_paid || 0) / 100,
                  currency: (invoice?.currency || "usd").toUpperCase(),
                  billing_reason: billingReason,
                  ...(renewalPlanName ? { plan_name: renewalPlanName } : {}),
                  items: buildStripeRenewalPurchaseItems(invoice, renewalPlanName),
                  ...buildStripeGaAttributionParams(subscriptionMetadata),
                },
              },
              buildSubscriptionRenewEvent({
                plan: renewalPlanName || undefined,
                value: (invoice?.amount_paid || 0) / 100,
                currency: (invoice?.currency || "usd").toUpperCase(),
                subscriptionId: subscriptionId || undefined,
                termNumber: resolveTermNumber(subscription, invoice),
                extra: buildStripeGaAttributionParams(subscriptionMetadata),
              }),
            ],
          });
          if (invoiceId) {
            sendMetaPurchaseEvent({
              transactionId: invoiceId,
              value: (invoice?.amount_paid || 0) / 100,
              currency: (invoice?.currency || "usd").toUpperCase(),
              email: invoice?.customer_email || null,
              metadata: subscriptionMetadata,
              contentIds: renewalPlanName ? [renewalPlanName] : null,
            });
          }
        }
        return NextResponse.json({ received: true });
      }

      await checkoutRepo.updateCreatedAtBySessionId(
        sessionId,
        new Date((invoice?.lines?.data[0]?.period?.start as number) * 1000)
      );

      try {
        const session = await stripe.checkout.sessions.retrieve(
          sessionId as string
        );
        if (session) {
          await handleReferralRewards(session, session.metadata);

          const metadata = session.metadata as Record<string, string | undefined>;
          const billingReason =
            typeof invoice?.billing_reason === "string"
              ? invoice.billing_reason
              : "";
          const purchaseType =
            billingReason === "subscription_cycle"
              ? "subscription_renewal"
              : "first_purchase";

          if (purchaseType === "subscription_renewal") {
            const renewalPlanName = resolveRenewalPlanName(metadata, invoice);
            void sendGa4Events({
              clientId: buildStripeGaClientId({
                metadata,
                customerId:
                  typeof invoice?.customer === "string" ? invoice.customer : null,
                userId: metadata?.user_id || null,
                sessionId: session.id,
                subscriptionId,
              }),
              userId: metadata?.user_id || undefined,
              gaSessionId: readGa4SessionIdForMp(metadata),
              events: [
                {
                  name: "purchase",
                  params: {
                    transaction_id: invoiceId || session.id,
                    invoice_id: invoiceId || "",
                    subscription_id: subscriptionId || "",
                    purchase_type: "subscription_renewal",
                    value: (invoice?.amount_paid || 0) / 100,
                    currency: (invoice?.currency || "usd").toUpperCase(),
                    billing_reason: billingReason,
                    ...(renewalPlanName ? { plan_name: renewalPlanName } : {}),
                    items: buildStripeRenewalPurchaseItems(invoice, renewalPlanName),
                    ...buildStripeGaAttributionParams(metadata),
                  },
                },
                buildSubscriptionRenewEvent({
                  plan: renewalPlanName || undefined,
                  value: (invoice?.amount_paid || 0) / 100,
                  currency: (invoice?.currency || "usd").toUpperCase(),
                  subscriptionId: subscriptionId || undefined,
                  termNumber: resolveTermNumber(subscription, invoice),
                  extra: buildStripeGaAttributionParams(metadata),
                }),
              ],
            });
            sendMetaPurchaseEvent({
              transactionId: String(invoiceId || session.id),
              value: (invoice?.amount_paid || 0) / 100,
              currency: (invoice?.currency || "usd").toUpperCase(),
              userId: metadata?.user_id || null,
              email: invoice?.customer_email || null,
              metadata,
              contentIds: renewalPlanName ? [renewalPlanName] : null,
            });
          }
        }
      } catch (err) {
        console.error(
          "Failed to process referral rewards for resolved sessionId:",
          err
        );
      }

      return NextResponse.json({ received: true });
    }

    if (event.type === "customer.subscription.deleted") {
      const subscription = event.data.object as Stripe.Subscription;

      // Always sync mirror first so CMS never keeps a stale "active" row.
      try {
        await mirrorStripeSubscriptionRow(subscription);
      } catch (err) {
        console.warn("Failed to mirror subscription.deleted", err);
      }

      let { user_id, checkout_id } = subscription.metadata;
      if (!user_id || !checkout_id) {
        if (subscription.latest_invoice) {
          try {
            const invoice = (await stripe.invoices.retrieve(
              subscription.latest_invoice as string
            )) as Stripe.Invoice;
            const pi = (invoice as any).payment_intent as string | null;

            if (pi) {
              const sessions = await stripe.checkout.sessions.list({
                payment_intent: pi,
                limit: 1,
              });
              const sess: any = sessions.data[0];

              if (sess?.metadata?.user_id) user_id = sess.metadata.user_id;
              if (sess?.id) checkout_id = sess.id;
            }
          } catch (err) {
            console.warn("   ❗️ Fallback #1 error:", err);
          }
        }
      }

      if (!user_id || !checkout_id) {
        try {
          const sessionsBySub = await stripe.checkout.sessions.list({
            subscription: subscription.id,
            limit: 1,
          });
          const sess2: any = sessionsBySub.data[0];

          if (sess2?.metadata?.user_id) user_id = sess2.metadata.user_id;
          if (sess2?.id) checkout_id = sess2.id;
        } catch (err) {
          console.warn("   ❗️ Fallback #2 error:", err);
        }
      }

      if (!user_id && subscription.latest_invoice) {
        try {
          const invoice = (await stripe.invoices.retrieve(
            subscription.latest_invoice as string
          )) as Stripe.Invoice;
          const email = invoice.customer_email;

          if (email) {
            const users = await authAdmin.users.getUserList({
              emailAddress: [email.trim().toLowerCase()],
            });
            if (users.data.length) {
              user_id = users.data[0].id;
            }
          }
        } catch (err) {
          console.warn("   ❗️ Fallback #3 error:", err);
        }
      }

      if (user_id && !checkout_id) {
        try {
          const lastCheckout = await checkoutRepo.findLastByUserId(user_id);
          if (lastCheckout) {
            checkout_id = String(lastCheckout.checkoutId);
          }
        } catch (err) {
          console.warn("   ❗️ Fallback #4 error:", err);
        }
      }

      const usableCheckoutId =
        checkout_id && checkout_id !== "{CHECKOUT_SESSION_ID}"
          ? checkout_id
          : null;

      // Downgrade entitlements whenever we know the user — do not require checkout_id.
      if (user_id) {
        if (await userHasAdminPlanOverride(user_id)) {
          logger.info(
            "Skipping free downgrade — admin entitlement override active",
            {
              component: "stripe_webhook",
              action: "skip_admin_plan_override",
              userId: user_id,
            }
          );
        } else {
          try {
            await updateUserPublicMetadata(user_id, {
              plan: "free",
              planType: "",
              planCancelled: false,
              planExpiresAt: null,
              planRenewsAt: null,
            });
          } catch (err) {
            logger.error("subscription.deleted: failed to downgrade plan", {
              component: "stripe_webhook",
              action: "subscription_deleted_downgrade_failed",
              userId: user_id,
              metadata: { error: err, subscriptionId: subscription.id },
            });
          }
        }
      } else {
        console.warn(
          "❌ subscription.deleted missing user_id for",
          subscription.id
        );
      }

      if (usableCheckoutId) {
        try {
          await checkoutRepo.updateStatus(usableCheckoutId, "cancelled");
        } catch (err) {
          console.warn(
            "Failed to mark checkout cancelled on subscription.deleted",
            err
          );
        }
      }

      // Log subscription cancelled
      try {
        await ActivityLogger.subscriptionCancelled(
          subscription.items.data[0]?.price?.id || "unknown",
          "webhook_cancelled",
          {
            subscriptionId: subscription.id,
            customerId: subscription.customer,
            checkoutId: usableCheckoutId,
          }
        );
      } catch (logErr) {
        console.error(
          "Subscription cancellation activity logging failed:",
          logErr
        );
      }

      const subscriptionMetadata =
        (subscription.metadata as Record<string, string | undefined>) || {};
      void sendGa4Events({
        clientId: buildStripeGaClientId({
          metadata: subscriptionMetadata,
          customerId:
            typeof subscription.customer === "string" ? subscription.customer : null,
          userId: user_id || subscriptionMetadata.user_id || null,
          sessionId: usableCheckoutId,
          subscriptionId: subscription.id,
        }),
        userId: user_id || subscriptionMetadata.user_id || undefined,
        gaSessionId: readGa4SessionIdForMp(subscriptionMetadata),
        events: [
          {
            name: "subscription_cancel",
            params: {
              subscription_id: subscription.id,
              transaction_id: usableCheckoutId || subscription.id,
              cancellation_reason: "stripe_subscription_deleted",
              plan: readMetadataValue(subscriptionMetadata, "plan_name") || undefined,
              days_subscribed: daysSinceUnix(subscription.start_date),
              mrr_lost: monthlyMrrFromPrice(subscription.items.data[0]?.price),
              will_expire_at: subscription.ended_at
                ? new Date(subscription.ended_at * 1000).toISOString()
                : subscription.cancel_at
                  ? new Date(subscription.cancel_at * 1000).toISOString()
                  : undefined,
              ...buildStripeGaAttributionParams(subscriptionMetadata),
            },
          },
        ],
      });

      return NextResponse.json({ received: true });
    }

    // Handle dispute events
    if (event.type === "charge.dispute.created") {
      const dispute = event.data.object as Stripe.Dispute;
      const charge = dispute.charge as string;

      try {
        // Get charge details to find user
        const chargeDetails = await stripe.charges.retrieve(charge);
        const sessionId = chargeDetails.metadata?.session_id;

        if (sessionId) {
          const checkoutRepo = new CheckoutRepository(documentsClient);
          const checkout = await checkoutRepo.findBySessionId(sessionId);

          if (checkout?.userId) {
            await ActivityLogger.disputeCreated(
              dispute.id,
              dispute.amount,
              dispute.reason || "unknown",
              {
                disputeId: dispute.id,
                chargeId: charge,
                sessionId: sessionId,
                reason: dispute.reason,
                status: dispute.status,
              }
            );
          }
        }
      } catch (logErr) {
        console.error("Dispute activity logging failed:", logErr);
      }

      return NextResponse.json({ received: true });
    }

    if (event.type === "charge.dispute.updated") {
      const dispute = event.data.object as Stripe.Dispute;
      const charge = dispute.charge as string;

      try {
        // Get charge details to find user
        const chargeDetails = await stripe.charges.retrieve(charge);
        const sessionId = chargeDetails.metadata?.session_id;

        if (sessionId) {
          const checkoutRepo = new CheckoutRepository(documentsClient);
          const checkout = await checkoutRepo.findBySessionId(sessionId);

          if (checkout?.userId) {
            await ActivityLogger.disputeResolved(dispute.id, dispute.status, {
              disputeId: dispute.id,
              chargeId: charge,
              sessionId: sessionId,
              reason: dispute.reason,
              status: dispute.status,
            });
          }
        }
      } catch (logErr) {
        console.error("Dispute resolution activity logging failed:", logErr);
      }

      return NextResponse.json({ received: true });
    }

    if (event.type === "charge.refunded") {
      const chargeObj = event.data.object as any;
      const refundId = chargeObj.id as string;

      // Admin CSM plan-change refunds tag metadata so we keep the subscription /
      // period-end cancel behavior instead of force-downgrading here.
      let skipSubscriptionCancel = false;
      try {
        const refundList = await stripe.refunds.list({
          charge: chargeObj.id as string,
          limit: 10,
        });
        skipSubscriptionCancel = refundList.data.some(
          (r) => r.metadata?.admin_skip_subscription_cancel === "true"
        );
      } catch (refundMetaErr) {
        console.warn(
          "charge.refunded: could not list refunds for admin skip check",
          refundMetaErr
        );
      }
      if (skipSubscriptionCancel) {
        logger.info("Skipping subscription cancel for admin plan-change refund", {
          component: "stripe_webhook",
          action: "charge_refunded_admin_skip",
          metadata: { chargeId: chargeObj.id, refundId },
        });
      }

      void sendGa4Events({
        clientId: buildStripeGaClientId({
          customerId:
            typeof chargeObj.customer === "string" ? chargeObj.customer : null,
          userId: null,
          sessionId: null,
          subscriptionId: null,
        }),
        events: [
          {
            name: "refund_request",
            params: {
              reason: skipSubscriptionCancel
                ? "admin_plan_change"
                : "charge_refunded",
              days_since_purchase: daysSinceUnix(chargeObj.created),
              value: (chargeObj.amount_refunded || chargeObj.amount || 0) / 100,
              currency: String(chargeObj.currency || "cad").toUpperCase(),
              transaction_id: chargeObj.id,
            },
          },
        ],
      });

      if (skipSubscriptionCancel) {
        return NextResponse.json({ received: true });
      }

      let sessionId: string | null = null;

      const paymentIntentId = chargeObj.payment_intent as string | undefined;
      if (paymentIntentId) {
        const resp = await stripe.checkout.sessions.list({
          payment_intent: paymentIntentId,
          limit: 10,
        });
        if (resp.data.length > 0) {
          const sortedSessions = resp.data.sort(
            (a, b) => (b as any).created - (a as any).created
          );
          sessionId = sortedSessions[0].id;
        }
      }

      if (!sessionId && chargeObj.invoice) {
        const inv: any = (await stripe.invoices.retrieve(
          chargeObj.invoice as string
        )) as Stripe.Invoice;
        const pi = inv.payment_intent as string | undefined;
        if (pi) {
          const resp2 = await stripe.checkout.sessions.list({
            payment_intent: pi,
            limit: 10,
          });
          if (resp2.data.length > 0) {
            const sortedSessions2 = resp2.data.sort(
              (a, b) => (b as any).created - (a as any).created
            );
            sessionId = sortedSessions2[0].id;
          }
        }
      }

      if (!sessionId) {
        let email = chargeObj.billing_details?.email;
        if (!email && chargeObj.invoice) {
          const inv = await stripe.invoices.retrieve(
            chargeObj.invoice as string
          );
          email = inv.customer_email ?? undefined;
        }

        if (email) {
          const users = await authAdmin.users.getUserList({
            emailAddress: [email.trim().toLowerCase()],
          });
          if (users.data.length) {
            const allCheckouts = await checkoutRepo.findAllByUserId(
              users.data[0].id
            );
            const refundedCheckout = allCheckouts.find(
              (c: any) => c.status === "refunded"
            );
            sessionId = refundedCheckout?.checkoutId ?? null;
          }
        }
      }

      // 4. Fallback: retrieve sessionId from subscription metadata
      if (!sessionId && chargeObj.invoice) {
        try {
          const invFallback = (await stripe.invoices.retrieve(
            chargeObj.invoice as string
          )) as any;
          const subId = invFallback.subscription as string | null;
          if (subId) {
            const sub = await stripe.subscriptions.retrieve(subId);
            const checkoutFromMeta = sub.metadata.checkout_id;
            if (checkoutFromMeta) {
              sessionId = checkoutFromMeta;
            }
          }
        } catch (err) {
          console.warn("   ❗️ Fallback #4 error:", err);
        }
      }

      if (!sessionId) {
        // Fallback: process refund via invoice.subscription like subscription.deleted
        if (chargeObj.invoice) {
          const inv = (await stripe.invoices.retrieve(
            chargeObj.invoice as string
          )) as any;
          const subscriptionId = inv.subscription as string | null;
          if (subscriptionId) {
            // Retrieve subscription metadata and cancel
            let subRecord: Stripe.Subscription | null = null;
            try {
              subRecord = await stripe.subscriptions.retrieve(subscriptionId);
            } catch (err: any) {
              if (err?.code === "resource_missing") {
                console.warn(
                  `❌ Subscription not found in fallback: ${subscriptionId}`
                );
              } else {
                throw err;
              }
            }
            await stripe.subscriptions.cancel(subscriptionId);
            const userId = subRecord?.metadata.user_id ?? null;
            const checkoutId = subRecord?.metadata.checkout_id ?? null;
            if (checkoutId) {
              await checkoutRepo.updateStatus(checkoutId, "refunded");
            }
            if (userId) {
              await authAdmin.users.updateUserMetadata(userId, {
                publicMetadata: { plan: "free" },
              });
            }
            return NextResponse.json({ received: true });
          }
        }
        // 5. Fallback: downgrade user via invoice.customer_email if still no update
        if (chargeObj.invoice) {
          try {
            const invEmail = (await stripe.invoices.retrieve(
              chargeObj.invoice as string
            )) as any;
            const customerEmail = invEmail.customer_email;
            if (customerEmail) {
              const usersByEmail = await authAdmin.users.getUserList({
                emailAddress: [customerEmail.trim().toLowerCase()],
              });
              if (usersByEmail.data.length) {
                const fallbackUserId = usersByEmail.data[0].id;
                await updateUserPublicMetadata(fallbackUserId, {
                  plan: "free",
                });
              }
            }
          } catch (err) {
            console.warn("   ❗️ Fallback #5 error:", err);
          }
        }
        // 6. Fallback: DB lookup for sessionId via billing email
        let emailForDB: string | undefined = chargeObj.billing_details?.email;
        if (!emailForDB && chargeObj.invoice) {
          const invEmailSearch = await stripe.invoices.retrieve(
            chargeObj.invoice as string
          );
          emailForDB = invEmailSearch.customer_email ?? undefined;
        }
        if (emailForDB) {
          const usersByEmail2 = await authAdmin.users.getUserList({
            emailAddress: [emailForDB.trim().toLowerCase()],
          });
          if (usersByEmail2.data.length) {
            const allCheckouts2 = await checkoutRepo.findAllByUserId(
              usersByEmail2.data[0].id
            );
            if (allCheckouts2.length) {
              const lastCheckout2 = allCheckouts2.sort(
                (a, b) =>
                  new Date((b as any).createdAt).getTime() -
                  new Date((a as any).createdAt).getTime()
              )[0];
              const resolvedSessionId = lastCheckout2.checkoutId;
              await checkoutRepo.updateStatus(resolvedSessionId, "refunded");
              return NextResponse.json({ received: true });
            }
          }
        }
        console.warn(
          `⚠️ Refund ${refundId} but no sessionId found — skipping.`
        );
        return NextResponse.json({ received: true });
      }

      await checkoutRepo.updateStatus(sessionId, "refunded");

      let userId: string | null = null;
      const sess = await stripe.checkout.sessions.retrieve(sessionId);

      if (sess.subscription) {
        try {
          const sub = await stripe.subscriptions.retrieve(
            sess.subscription as string
          );
          userId = sub.metadata.user_id ?? null;

          await stripe.subscriptions.cancel(sub.id);
        } catch (err: any) {
          if (err?.code === "resource_missing") {
            console.warn(`❌ Subscription not found: ${sess.subscription}`);
          } else {
            throw err;
          }
        }
      }

      if (!userId) {
        const record = await checkoutRepo.findBySessionId(sessionId);
        userId = record?.userId != null ? String(record.userId) : null;
      }

      if (userId) {
        await updateUserPublicMetadata(userId, { plan: "free" });
      } else {
        console.warn(`⚠️ Cannot find user for refunded session ${sessionId}.`);
      }

      return NextResponse.json({ received: true });
    }

    return NextResponse.json({ received: true });
  } catch (err) {
    console.error("Webhook handler error:", err);
    return NextResponse.json(
      { error: "Webhook handler failure" },
      { status: 500 }
    );
  }
}
