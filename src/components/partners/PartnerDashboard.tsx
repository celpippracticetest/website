"use client";

/** Partner Program v1: /partner dashboard (desktop + mobile per the design handoff). */

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import type { PartnerDashboard as Data } from "@/lib/partners/admin";

const cad = (cents: number) => `${cents < 0 ? "-" : ""}C$${(Math.abs(cents) / 100).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric" });
const planName = (plan: string) => plan.charAt(0).toUpperCase() + plan.slice(1);

function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      return;
    }
    setCopied(key);
    window.setTimeout(() => setCopied((c) => (c === key ? null : c)), 2000);
  };
  return { copied, copy };
}

export default function PartnerDashboard({ data, shareLink }: { data: Data; shareLink: string }) {
  const { copied, copy } = useCopy();
  const empty = data.recentPayments.length === 0;
  const payoutCaption =
    data.partner.payoutMethod === "international"
      ? "Paid monthly by international transfer"
      : "Paid monthly by Interac e-Transfer";

  return (
    <div className="w-full bg-[#F4F7FF] text-[#212E42]">
      <div className="mx-auto flex w-full max-w-[1240px] flex-col gap-6 px-4 py-6 screen744:px-6 screen744:py-8">
        <div>
          <h1 className="m-0 text-[26px] font-bold screen744:text-[32px]">Partner Dashboard</h1>
          <p className="mt-1 mb-0 text-[14px] text-[#5B6B82]">
            Code <strong className="text-[#212E42]">{data.partner.code}</strong> · 50% of every payment,
            renewals included
          </p>
        </div>

        <div className="flex flex-wrap gap-3">
          <section className="flex min-w-[300px] flex-[1_1_460px] flex-col gap-4 rounded-[16px] border border-[#E3E8F2] bg-white p-5 shadow-[0_1px_2px_rgba(33,46,66,.06),0_4px_14px_rgba(33,46,66,.05)]">
            <div>
              <p className="m-0 mb-2 text-[14px] font-semibold text-[#5B6B82]">Your code</p>
              <div className="flex items-center justify-between gap-3 rounded-[12px] border-[1.5px] border-dashed border-[#C9D5F5] bg-[#F4F7FF] py-2 pr-2 pl-4">
                <span className="text-[22px] font-extrabold tracking-[0.06em] text-[#2554D6]">
                  {data.partner.code}
                </span>
                <button
                  type="button"
                  onClick={() => copy("code", data.partner.code)}
                  className="inline-flex h-11 min-w-[96px] cursor-pointer items-center justify-center gap-1.5 rounded-full border-0 bg-[#2554D6] px-4 text-[15px] font-semibold text-white shadow-[3px_3px_0_#C9D5F5]"
                >
                  {copied === "code" ? <Check className="h-4 w-4" aria-hidden /> : null}
                  {copied === "code" ? "Copied" : "Copy"}
                </button>
              </div>
            </div>
            <div>
              <p className="m-0 mb-2 text-[14px] font-semibold text-[#5B6B82]">Your link</p>
              <div className="flex items-center gap-3">
                <div className="min-w-0 flex-1 truncate rounded-[12px] border border-[#E3E8F2] bg-white px-4 py-3 text-[14px] text-[#37465C]">
                  {shareLink}
                </div>
                <button
                  type="button"
                  aria-label="Copy link"
                  onClick={() => copy("link", `https://${shareLink}`)}
                  className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full border-0 bg-[#E8EEFB] text-[#2554D6]"
                >
                  {copied === "link" ? <Check className="h-5 w-5" aria-hidden /> : <Copy className="h-5 w-5" aria-hidden />}
                </button>
              </div>
            </div>
          </section>

          <div className="grid min-w-[300px] flex-[1_1_460px] grid-cols-2 gap-3">
            <div className="flex flex-col justify-between rounded-[16px] bg-[#2554D6] p-5 text-white shadow-[0_1px_2px_rgba(33,46,66,.06),0_4px_14px_rgba(33,46,66,.05)]">
              <p className="m-0 text-[14px] font-semibold text-white/85">Owed to you</p>
              <p className="my-2 text-[30px] font-extrabold tabular-nums">{cad(data.owedCad)}</p>
              <p className="m-0 text-[12px] font-medium text-white/85">{payoutCaption}</p>
            </div>
            <div className="flex flex-col justify-between rounded-[16px] border border-[#E3E8F2] bg-white p-5 shadow-[0_1px_2px_rgba(33,46,66,.06),0_4px_14px_rgba(33,46,66,.05)]">
              <p className="m-0 text-[14px] font-semibold text-[#5B6B82]">Paid so far</p>
              <p className="my-2 text-[30px] font-extrabold text-[#0C1628] tabular-nums">{cad(data.paidSoFarCad)}</p>
              <p className="m-0 text-[12px] font-medium text-[#5B6B82]">
                Across {data.payoutCount} {data.payoutCount === 1 ? "payout" : "payouts"}
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3">
          {[
            ["Signups", data.signups, "Joined with your link or code"],
            ["Paying customers", data.payingCustomers, "Made at least one payment"],
            ["Active subscribers", data.activeSubscribers, "Earning you renewals now"],
          ].map(([label, value, caption]) => (
            <div
              key={label as string}
              className="rounded-[16px] border border-[#E3E8F2] bg-white p-4 shadow-[0_1px_2px_rgba(33,46,66,.06),0_4px_14px_rgba(33,46,66,.05)] screen744:p-5"
            >
              <p className="m-0 text-[13px] font-semibold text-[#5B6B82] screen744:text-[14px]">{label}</p>
              <p className="my-1 text-[26px] font-bold text-[#0C1628] tabular-nums screen744:text-[30px]">{value}</p>
              <p className="m-0 text-[12px] text-[#5B6B82]">{caption}</p>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap gap-3">
          <section className="min-w-0 flex-[1_1_620px] rounded-[16px] border border-[#E3E8F2] bg-white p-5 shadow-[0_1px_2px_rgba(33,46,66,.06),0_4px_14px_rgba(33,46,66,.05)]">
            <h2 className="m-0 text-[20px] font-semibold">Recent payments from your followers</h2>
            {empty ? (
              <p className="mt-4 mb-0 text-[14px] text-[#5B6B82]">No payments yet. Share your code to get started.</p>
            ) : (
              <>
                {/* Desktop / tablet table */}
                <div className="mt-4 hidden overflow-x-auto screen744:block">
                  <table className="w-full min-w-[520px] border-collapse text-left text-[14px]">
                    <thead>
                      <tr className="border-b border-[#E3E8F2] text-[12px] font-medium text-[#5B6B82]">
                        <th className="py-2 pr-3 font-medium">Date</th>
                        <th className="py-2 pr-3 font-medium">Plan</th>
                        <th className="py-2 pr-3 font-medium">Payment</th>
                        <th className="py-2 pr-3 font-medium">They paid</th>
                        <th className="py-2 text-right font-medium">Your share</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.recentPayments.map((p) => (
                        <tr key={p.id} className="border-b border-[#E3E8F2] last:border-0">
                          <td className="py-3 pr-3 text-[#37465C]">{shortDate(p.date)}</td>
                          <td className="py-3 pr-3">{planName(p.plan)}</td>
                          <td className="py-3 pr-3 text-[#37465C]">{p.paymentLabel}</td>
                          <td className={`py-3 pr-3 tabular-nums ${p.refunded ? "text-[#98A2B3] line-through" : ""}`}>
                            {cad(p.paidCad)}
                          </td>
                          <td className="py-3 text-right font-bold tabular-nums">
                            {p.refunded ? (
                              <span className="inline-flex items-center gap-2">
                                <span className="rounded-full bg-[#FDE2E1] px-2.5 py-1 text-[12px] font-semibold text-[#A33A4C]">Refunded</span>
                                C$0.00
                              </span>
                            ) : (
                              cad(p.shareCad)
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {/* Mobile rows */}
                <ul className="mt-3 mb-0 list-none p-0 screen744:hidden">
                  {data.recentPayments.map((p) => (
                    <li key={p.id} className="flex items-start justify-between gap-3 border-b border-[#E3E8F2] py-3 last:border-0">
                      <div>
                        <p className="m-0 text-[14px] font-semibold">
                          {planName(p.plan)} · {p.paymentLabel === "First (50% off)" ? "First payment" : p.paymentLabel}
                        </p>
                        <p className="m-0 text-[12px] text-[#5B6B82]">{shortDate(p.date)}</p>
                      </div>
                      <div className="flex flex-col items-end gap-1">
                        <span className="text-[14px] font-bold tabular-nums">{p.refunded ? "C$0.00" : cad(p.shareCad)}</span>
                        {p.refunded ? (
                          <span className="rounded-full bg-[#FDE2E1] px-2 py-0.5 text-[12px] font-semibold text-[#A33A4C]">Refunded</span>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
            <p className="mt-4 mb-0 text-[12px] text-[#5B6B82]">
              Your share is 50% of what they paid, after payment processing fees and before tax.
            </p>
          </section>

          {data.payouts.length > 0 ? (
            <section className="min-w-[280px] flex-[1_1_320px] rounded-[16px] border border-[#E3E8F2] bg-white p-5 shadow-[0_1px_2px_rgba(33,46,66,.06),0_4px_14px_rgba(33,46,66,.05)]">
              <h2 className="m-0 text-[20px] font-semibold">Payout history</h2>
              <ul className="mt-3 mb-0 list-none p-0">
                {data.payouts.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3 border-b border-[#E3E8F2] py-3 last:border-0">
                    <div>
                      <p className="m-0 text-[14px] font-semibold">{shortDate(p.paidAt)}</p>
                      <p className="m-0 text-[12px] text-[#5B6B82]">
                        {p.method === "international" ? "International transfer" : "Interac e-Transfer"}
                      </p>
                    </div>
                    <span className="text-[14px] font-bold tabular-nums">{cad(p.amountCad)}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}
