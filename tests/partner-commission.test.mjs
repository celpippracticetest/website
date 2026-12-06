// Run: node --test tests/partner-commission.test.mjs
// Partner Program v1 money rules, checked against the spec's worked examples.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  partnerCommissionCents,
  normalizePartnerCode,
  isUserReferralCode,
  formatCad,
} from "../src/lib/partners/constants.ts";

test("spec example: C$49.99 renewal, C$1.75 fee -> C$24.12", () => {
  assert.equal(partnerCommissionCents(4999, 175, 0), 2412);
});

test("spec example: C$25.00 first payment, C$1.03 fee -> C$11.99", () => {
  assert.equal(partnerCommissionCents(2500, 103, 0), 1199);
});

test("tax is taken out before the 50% share", () => {
  // C$56.49 paid incl. C$6.50 tax, C$1.94 fee -> (5649 - 194 - 650) / 2 = 2402.5 -> 2403
  assert.equal(partnerCommissionCents(5649, 194, 650), 2403);
});

test("never negative", () => {
  assert.equal(partnerCommissionCents(100, 150, 0), 0);
});

test("partner codes: letters/digits, upper case, not REF- codes", () => {
  assert.equal(normalizePartnerCode(" aman50 "), "AMAN50");
  assert.equal(normalizePartnerCode("AMAN-50"), null);
  assert.equal(normalizePartnerCode("REF-AB12CD"), null);
  assert.equal(normalizePartnerCode(""), null);
  assert.equal(isUserReferralCode("ref-ab12cd"), true);
  assert.equal(isUserReferralCode("AMAN50"), false);
});

test("formatCad", () => {
  assert.equal(formatCad(2412), "C$24.12");
  assert.equal(formatCad(-1199), "-C$11.99");
});
