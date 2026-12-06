"use client";

/** Partner Program v1: public landing page at /partners (copy from the design canvas). */

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  BarChart3,
  BookOpen,
  Bot,
  Check,
  ChevronDown,
  FileText,
  Globe,
  GraduationCap,
  Instagram,
  Landmark,
  MessageCircle,
  RefreshCw,
  Sparkles,
  Youtube,
} from "lucide-react";

const FAQ = [
  {
    q: "How long do I earn from each follower?",
    a: "For as long as they stay subscribed. If someone renews for 3 months, you earn from all 3 payments.",
  },
  {
    q: "Who gets an invite?",
    a: "Creators, tutors, schools and group admins whose audience is preparing for CELPIP or moving to Canada. Any size is welcome; we review every request by hand.",
  },
  {
    q: "When and how do I get paid?",
    a: "Once a month: by Interac e-Transfer in Canada, or by an international transfer service elsewhere. Balances under C$25 carry over to the next month.",
  },
  {
    q: "What happens if a follower asks for a refund?",
    a: "The commission on that payment is reversed and comes off your next payout. You see it marked Refunded in your dashboard.",
  },
  {
    q: "Is there a posting schedule?",
    a: "No. Share your code whenever it fits your content: pin it under a video, add it to your bio or mention it in a lesson.",
  },
];

const PLATFORMS = ["YouTube", "Instagram", "TikTok", "Telegram or WhatsApp group", "Tutor or school", "Other"];
const SIZES = ["Under 1,000", "1,000 to 10,000", "10,000 to 50,000", "50,000 to 200,000", "Over 200,000"];

export default function PartnersLanding() {
  return (
    <div className="w-full bg-[#F4F7FF] pt-[96px] text-[#212E42] screen1280:pt-[112px]">
      <div className="mx-auto flex w-full max-w-[1240px] flex-col gap-16 px-5 pb-16 screen744:px-8">
        {/* Hero */}
        <section className="flex flex-col items-center gap-10 min-[960px]:flex-row min-[960px]:items-center">
          <div className="flex flex-1 flex-col gap-5">
            <div className="flex flex-wrap gap-2">
              <span className="rounded-full bg-[#E8EEFB] px-3 py-1 text-[12px] font-semibold text-[#2554D6]">CPT Partner Program</span>
              <span className="rounded-full bg-[#FCF0C4] px-3 py-1 text-[12px] font-semibold text-[#8A5A00]">Invite only</span>
            </div>
            <h1 className="m-0 text-[38px] leading-[1.1] font-bold tracking-[-0.02em] screen744:text-[56px] screen744:leading-[62px]">
              Earn 50% of Every Payment <span className="text-[#4A7CF7]">Your Followers</span>{" "}
              <span className="text-[#E9845E] italic">Make.</span>
            </h1>
            <p className="m-0 max-w-[560px] text-[18px] leading-[28px] text-[#37465C]">
              Your own code gives your audience 50% off their first payment. You earn half of everything they pay,
              renewals included, for as long as they stay subscribed.
            </p>
            <div className="flex flex-wrap gap-3">
              <a href="#request" className="rounded-full bg-[#2554D6] px-6 py-3 text-[15px] font-semibold text-white no-underline shadow-[3px_3px_0_#C9D5F5]">
                Request an Invite
              </a>
              <a href="#payouts" className="rounded-full border-[1.5px] border-[#C9D5F5] bg-white px-6 py-3 text-[15px] font-semibold text-[#2554D6] no-underline">
                See How Payouts Work
              </a>
            </div>
            <ul className="m-0 flex list-none flex-wrap gap-x-5 gap-y-2 p-0 text-[14px] text-[#37465C]">
              {["No posting schedule", "No minimum followers", "Paid monthly"].map((t) => (
                <li key={t} className="flex items-center gap-1.5">
                  <Check className="h-4 w-4 text-[#0B7D64]" aria-hidden /> {t}
                </li>
              ))}
            </ul>
          </div>
          <div className="relative flex w-full max-w-[420px] justify-center pt-[112px] min-[960px]:pt-0">
            <Image
              src="/images/partners/beaver-full-body.png"
              alt=""
              width={170}
              height={204}
              className="absolute top-0 left-1/2 z-[1] h-auto w-[100px] -translate-x-1/2 min-[960px]:-top-10 min-[960px]:-left-[150px] min-[960px]:w-[170px] min-[960px]:translate-x-0"
            />
            <div className="relative w-full max-w-[340px] rounded-[16px] border border-[#E3E8F2] bg-white p-5 shadow-[0_1px_2px_rgba(33,46,66,.06),0_4px_14px_rgba(33,46,66,.05)]">
              <p className="m-0 text-[12px] font-semibold tracking-[0.06em] text-[#5B6B82] uppercase">Example</p>
              <p className="mt-1 mb-3 text-[15px] font-semibold">One follower on the monthly plan</p>
              {[
                ["Month 1", "They pay C$25.00 (50% off)", "~C$12"],
                ["Month 2", "Renewal at C$49.99", "~C$24"],
                ["Month 3", "Renewal at C$49.99", "~C$24"],
              ].map(([m, d, v]) => (
                <div key={m} className="flex items-center justify-between gap-3 border-b border-[#E3E8F2] py-2.5 text-[14px]">
                  <div>
                    <p className="m-0 font-semibold">{m}</p>
                    <p className="m-0 text-[12px] text-[#5B6B82]">{d}</p>
                  </div>
                  <span className="font-bold tabular-nums">{v}</span>
                </div>
              ))}
              <div className="mt-3 flex items-center justify-between rounded-[12px] bg-[#D7F5EC] px-3 py-2.5 text-[#0B7D64]">
                <span className="text-[14px] font-semibold">You earn in 3 months</span>
                <span className="text-[18px] font-extrabold tabular-nums">~C$60</span>
              </div>
              <p className="mt-3 mb-0 text-[12px] text-[#5B6B82]">
                And about C$24 every month after that, for as long as they stay.
              </p>
            </div>
          </div>
        </section>

        {/* How it works */}
        <section>
          <h2 className="m-0 mb-5 text-[28px] font-semibold">How It Works</h2>
          <div className="grid gap-3 screen744:grid-cols-3">
            {[
              ["Request an invite", "Tell us where you post and who your audience is. We review every request by hand."],
              ["Sign and get your code", "Sign the simple contract covering commission and payments. Your code and share link are live right away."],
              ["Share when it fits", "Pin it under a video, add it to your bio or mention it in a lesson. Track signups and earnings in your dashboard."],
            ].map(([t, d], i) => (
              <div key={t} className="rounded-[16px] border border-[#E3E8F2] bg-white p-5 shadow-[0_1px_2px_rgba(33,46,66,.06),0_4px_14px_rgba(33,46,66,.05)]">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#2554D6] text-[14px] font-bold text-white">{i + 1}</span>
                <h3 className="mt-3 mb-1 text-[18px] font-semibold">{t}</h3>
                <p className="m-0 text-[14px] leading-[22px] text-[#37465C]">{d}</p>
              </div>
            ))}
          </div>
        </section>

        {/* What followers get */}
        <section>
          <h2 className="m-0 text-[28px] font-semibold">What Your Followers Get</h2>
          <p className="mt-2 mb-5 text-[16px] text-[#37465C]">50% off their first payment on a platform trusted by 70k+ test-takers.</p>
          <div className="grid gap-3 screen744:grid-cols-2 screen1280:grid-cols-4">
            {[
              [FileText, "#E8EEFB", "#2554D6", "Full CELPIP practice tests", "Every skill, plus full mock exams that run like the real test."],
              [Sparkles, "#FFF1E8", "#E07A45", "AI scoring for Speaking and Writing", "A score out of 12 with feedback on every answer."],
              [Bot, "#D7F5EC", "#0B7D64", "An AI tutor to chat with", "Ask Beavo anything about the test, any time."],
              [BookOpen, "#F7E6FB", "#B23FE0", "Vocabulary builder", "Save words while practicing and review them with flashcards."],
            ].map(([Icon, bg, fg, t, d]) => {
              const I = Icon as typeof FileText;
              return (
                <div key={t as string} className="rounded-[16px] border border-[#E3E8F2] bg-white p-5 shadow-[0_1px_2px_rgba(33,46,66,.06),0_4px_14px_rgba(33,46,66,.05)]">
                  <span className="flex h-10 w-10 items-center justify-center rounded-[12px]" style={{ background: bg as string, color: fg as string }}>
                    <I className="h-5 w-5" aria-hidden />
                  </span>
                  <h3 className="mt-3 mb-1 text-[16px] font-semibold">{t as string}</h3>
                  <p className="m-0 text-[14px] leading-[22px] text-[#37465C]">{d as string}</p>
                </div>
              );
            })}
          </div>
        </section>

        {/* Audience */}
        <section>
          <h2 className="m-0 mb-5 text-[28px] font-semibold">Made for People Who Help Test-Takers</h2>
          <div className="flex flex-wrap gap-3">
            {[
              [Youtube, "YouTube creators"],
              [Instagram, "Instagram and TikTok creators"],
              [GraduationCap, "CELPIP tutors and schools"],
              [MessageCircle, "Telegram and WhatsApp group admins"],
            ].map(([Icon, t]) => {
              const I = Icon as typeof Youtube;
              return (
                <span key={t as string} className="inline-flex items-center gap-2 rounded-full border border-[#E3E8F2] bg-white px-4 py-2.5 text-[14px] font-medium">
                  <I className="h-[18px] w-[18px] text-[#2554D6]" aria-hidden /> {t as string}
                </span>
              );
            })}
          </div>
        </section>

        {/* Payouts */}
        <section id="payouts" className="scroll-mt-28 rounded-[16px] bg-[#E8EEFB] p-6 screen744:p-8">
          <div className="flex flex-col gap-6 min-[960px]:flex-row min-[960px]:items-center">
            <div className="min-[960px]:max-w-[360px]">
              <h2 className="m-0 text-[28px] font-semibold">Monthly Payouts, Wherever You Are</h2>
              <p className="mt-2 mb-0 text-[16px] leading-[26px] text-[#37465C]">
                Your earnings are paid once a month. You see every signup and payment in your dashboard as it happens.
              </p>
            </div>
            <div className="grid flex-1 gap-3 screen744:grid-cols-2">
              {[
                [Landmark, "In Canada", "Interac e-Transfer"],
                [Globe, "Outside Canada", "An international transfer service"],
                [RefreshCw, "Renewals included", "You earn from every payment, not just the first"],
                [BarChart3, "Live dashboard", "Clicks, signups, payments and earnings"],
              ].map(([Icon, t, d]) => {
                const I = Icon as typeof Landmark;
                return (
                  <div key={t as string} className="rounded-[12px] bg-white p-4">
                    <I className="h-5 w-5 text-[#2554D6]" aria-hidden />
                    <p className="mt-2 mb-0 text-[15px] font-semibold">{t as string}</p>
                    <p className="m-0 text-[13px] text-[#5B6B82]">{d as string}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Request */}
        <section id="request" className="scroll-mt-28 flex flex-col gap-8 min-[960px]:flex-row">
          <div className="min-[960px]:max-w-[420px]">
            <h2 className="m-0 text-[28px] font-semibold">Request an Invite</h2>
            <p className="mt-2 mb-5 text-[16px] leading-[26px] text-[#37465C]">
              The program is invite only, so we can give every partner real support. If it&apos;s a fit, we&apos;ll email
              you an invite with your contract.
            </p>
            <div className="rounded-[16px] bg-[#FFF8EC] p-5">
              <p className="m-0 mb-2 text-[15px] font-semibold">What we look for</p>
              <ul className="m-0 flex list-none flex-col gap-2 p-0 text-[14px] text-[#37465C]">
                {[
                  "An audience preparing for CELPIP or moving to Canada",
                  "Honest content: you'd recommend CPT because it helps",
                  "Any size. Small, engaged audiences are welcome",
                ].map((t) => (
                  <li key={t} className="flex items-start gap-2">
                    <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#0B7D64]" aria-hidden /> {t}
                  </li>
                ))}
              </ul>
            </div>
            <p className="mt-4 mb-0 text-[14px] text-[#37465C]">
              Already a partner?{" "}
              <Link href="/sign-in?redirect_url=/partner" className="font-semibold text-[#2554D6]">
                Sign in to your dashboard
              </Link>
            </p>
          </div>
          <RequestForm />
        </section>

        {/* FAQ */}
        <section>
          <h2 className="m-0 mb-5 text-[28px] font-semibold">Questions Partners Ask</h2>
          <FaqList />
        </section>
      </div>
    </div>
  );
}

function RequestForm() {
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    fullName: "",
    email: "",
    platform: PLATFORMS[0],
    profileLink: "",
    audienceSize: SIZES[0],
    audienceLocation: "",
    notes: "",
  });
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm({ ...form, [k]: e.target.value });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setState("sending");
    setError(null);
    try {
      const res = await fetch("/api/partners/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Couldn't send your request. Please try again.");
      setState("sent");
    } catch (err) {
      setError((err as Error).message);
      setState("idle");
    }
  };

  if (state === "sent") {
    return (
      <div className="flex flex-1 items-center justify-center rounded-[16px] border border-[#E3E8F2] bg-white p-8 text-center text-[16px] font-semibold shadow-[0_1px_2px_rgba(33,46,66,.06),0_4px_14px_rgba(33,46,66,.05)]">
        Thanks, we&apos;ll be in touch if it&apos;s a fit.
      </div>
    );
  }

  return (
    <form
      onSubmit={submit}
      className="flex flex-1 flex-col gap-4 rounded-[16px] border border-[#E3E8F2] bg-white p-5 shadow-[0_1px_2px_rgba(33,46,66,.06),0_4px_14px_rgba(33,46,66,.05)] screen744:p-6"
    >
      <div className="grid gap-4 screen744:grid-cols-2">
        <label className="flex flex-col gap-1.5 text-[14px] font-medium">
          Full name
          <input required value={form.fullName} onChange={set("fullName")} className="rounded-[12px] border border-[#E3E8F2] px-3 py-2.5 text-[15px] font-normal focus:border-[#2554D6] focus:outline-none" />
        </label>
        <label className="flex flex-col gap-1.5 text-[14px] font-medium">
          Email
          <input required type="email" value={form.email} onChange={set("email")} className="rounded-[12px] border border-[#E3E8F2] px-3 py-2.5 text-[15px] font-normal focus:border-[#2554D6] focus:outline-none" />
        </label>
        <label className="flex flex-col gap-1.5 text-[14px] font-medium">
          Main platform
          <select value={form.platform} onChange={set("platform")} className="rounded-[12px] border border-[#E3E8F2] bg-white px-3 py-2.5 text-[15px] font-normal focus:border-[#2554D6] focus:outline-none">
            {PLATFORMS.map((p) => <option key={p}>{p}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1.5 text-[14px] font-medium">
          Channel or profile link
          <input required value={form.profileLink} onChange={set("profileLink")} className="rounded-[12px] border border-[#E3E8F2] px-3 py-2.5 text-[15px] font-normal focus:border-[#2554D6] focus:outline-none" />
        </label>
        <label className="flex flex-col gap-1.5 text-[14px] font-medium">
          Audience size
          <select value={form.audienceSize} onChange={set("audienceSize")} className="rounded-[12px] border border-[#E3E8F2] bg-white px-3 py-2.5 text-[15px] font-normal focus:border-[#2554D6] focus:outline-none">
            {SIZES.map((s) => <option key={s}>{s}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1.5 text-[14px] font-medium">
          Where most of your audience lives
          <input required value={form.audienceLocation} onChange={set("audienceLocation")} className="rounded-[12px] border border-[#E3E8F2] px-3 py-2.5 text-[15px] font-normal focus:border-[#2554D6] focus:outline-none" />
        </label>
      </div>
      <label className="flex flex-col gap-1.5 text-[14px] font-medium">
        Anything else we should know? (optional)
        <textarea rows={4} value={form.notes} onChange={set("notes")} className="rounded-[12px] border border-[#E3E8F2] px-3 py-2.5 text-[15px] font-normal focus:border-[#2554D6] focus:outline-none" />
      </label>
      {error ? (
        <p role="alert" className="m-0 rounded-[12px] bg-[#FDE2E1] px-3 py-2 text-[14px] text-[#A33A4C]">
          {error}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={state === "sending"}
        className="h-12 cursor-pointer rounded-full border-0 bg-[#2554D6] text-[15px] font-semibold text-white shadow-[3px_3px_0_#C9D5F5] disabled:opacity-60"
      >
        {state === "sending" ? "Sending…" : "Request an Invite"}
      </button>
      <p className="m-0 text-center text-[13px] text-[#5B6B82]">Free to join · No posting schedule</p>
    </form>
  );
}

function FaqList() {
  const [open, setOpen] = useState<number | null>(0);
  return (
    <div className="flex flex-col gap-3">
      {FAQ.map((item, i) => {
        const isOpen = open === i;
        return (
          <div key={item.q} className="rounded-[12px] border border-[#E3E8F2] bg-white">
            <button
              type="button"
              aria-expanded={isOpen}
              onClick={() => setOpen(isOpen ? null : i)}
              className="flex w-full cursor-pointer items-center justify-between gap-3 border-0 bg-transparent px-5 py-4 text-left text-[16px] font-semibold text-[#212E42]"
            >
              {item.q}
              <ChevronDown className={`h-5 w-5 shrink-0 transition-transform ${isOpen ? "rotate-180" : ""}`} aria-hidden />
            </button>
            {isOpen ? <p className="m-0 px-5 pb-4 text-[15px] leading-[24px] text-[#37465C]">{item.a}</p> : null}
          </div>
        );
      })}
    </div>
  );
}
