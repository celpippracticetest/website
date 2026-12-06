"use client";

/** CMS: Partner Program v1 — add/edit/pause partners and record monthly payouts. */

import { useCallback, useEffect, useState } from "react";

type PayoutMethod = "etransfer" | "international";

type PartnerRow = {
  id: string;
  name: string;
  code: string;
  status: "active" | "paused";
  payoutMethod: PayoutMethod;
  payoutEmail: string;
  accountEmail: string;
  owedCad: number;
  createdAt: string;
};

type DueRow = {
  partnerId: string;
  name: string;
  code: string;
  payoutMethod: PayoutMethod;
  payoutEmail: string;
  amountCad: number;
  rows: number;
};

const cad = (cents: number) => `${cents < 0 ? "-" : ""}C$${(Math.abs(cents) / 100).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const methodLabel = (m: PayoutMethod) => (m === "international" ? "International transfer" : "Interac e-Transfer");


export default function PartnersAdmin() {
  const [partners, setPartners] = useState<PartnerRow[]>([]);
  const [due, setDue] = useState<DueRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [p, d] = await Promise.all([
        fetch("/api/admin/partners", { cache: "no-store" }).then((r) => r.json()),
        fetch("/api/admin/partner-payouts", { cache: "no-store" }).then((r) => r.json()),
      ]);
      if (p.error || d.error) throw new Error(p.error || d.error);
      setPartners(p.partners ?? []);
      setDue(d.due ?? []);
    } catch (e) {
      setError((e as Error).message || "Could not load partners.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="mx-auto max-w-6xl space-y-8 p-4 md:p-8">
      <div>
        <h1 className="text-2xl font-semibold text-gray-900">Partners</h1>
        <p className="mt-1 text-sm text-gray-600">
          Invite-only Partner Program: followers get 50% off their first payment; partners earn
          50% of every payment (after Stripe fees, before tax), paid monthly by hand.
        </p>
      </div>

      {error ? (
        <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </p>
      ) : null}

      <AddPartnerForm onAdded={load} />

      <section className="rounded-xl border border-gray-200 bg-white p-4 md:p-6">
        <h2 className="text-lg font-semibold text-gray-900">Payouts due</h2>
        <p className="mt-1 text-sm text-gray-600">
          Unpaid commissions older than 2 days, refunds netted. Partners under C$25 carry over to
          next month. Pay them outside the system, then record the reference here.
        </p>
        {loading ? (
          <p className="mt-4 text-sm text-gray-500">Loading…</p>
        ) : due.length === 0 ? (
          <p className="mt-4 text-sm text-gray-500">Nothing to pay right now.</p>
        ) : (
          <div className="mt-4 space-y-3">
            {due.map((d) => (
              <PayoutRow key={d.partnerId} row={d} onPaid={load} />
            ))}
          </div>
        )}
      </section>

      <section className="rounded-xl border border-gray-200 bg-white p-4 md:p-6">
        <h2 className="text-lg font-semibold text-gray-900">All partners</h2>
        {loading ? (
          <p className="mt-4 text-sm text-gray-500">Loading…</p>
        ) : partners.length === 0 ? (
          <p className="mt-4 text-sm text-gray-500">No partners yet.</p>
        ) : (
          <div className="mt-4 space-y-3">
            {partners.map((p) => (
              <PartnerItem key={p.id} partner={p} onChanged={load} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

function AddPartnerForm({ onAdded }: { onAdded: () => void }) {
  const [form, setForm] = useState({
    email: "",
    name: "",
    code: "",
    payoutMethod: "etransfer" as PayoutMethod,
    payoutEmail: "",
  });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/partners", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not add the partner.");
      setMsg({ kind: "ok", text: `Added ${data.partner.name} with code ${data.partner.code}.` });
      setForm({ email: "", name: "", code: "", payoutMethod: "etransfer", payoutEmail: "" });
      onAdded();
    } catch (err) {
      setMsg({ kind: "err", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-xl border border-gray-200 bg-white p-4 md:p-6">
      <h2 className="text-lg font-semibold text-gray-900">Add partner</h2>
      <p className="mt-1 text-sm text-gray-600">
        The partner needs a CPT account first. The code can't be changed later; a Stripe promotion
        code is created for it.
      </p>
      <form onSubmit={submit} className="mt-4 grid gap-3 md:grid-cols-2">
        <label className="text-sm text-gray-700">
          CPT account email
          <input className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none" type="email" required value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </label>
        <label className="text-sm text-gray-700">
          Display name (shown to followers, e.g. "Aman K.")
          <input className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none" required value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </label>
        <label className="text-sm text-gray-700">
          Code (letters and digits, e.g. AMAN50)
          <input className={`w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none uppercase`} required pattern="[A-Za-z0-9]{2,32}" value={form.code}
            onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} />
        </label>
        <label className="text-sm text-gray-700">
          Payout method
          <select className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none" value={form.payoutMethod}
            onChange={(e) => setForm({ ...form, payoutMethod: e.target.value as PayoutMethod })}>
            <option value="etransfer">Interac e-Transfer</option>
            <option value="international">International transfer</option>
          </select>
        </label>
        <label className="text-sm text-gray-700 md:col-span-2">
          Payout email
          <input className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none" type="email" required value={form.payoutEmail}
            onChange={(e) => setForm({ ...form, payoutEmail: e.target.value })} />
        </label>
        {msg ? (
          <p role={msg.kind === "err" ? "alert" : "status"}
            className={`md:col-span-2 text-sm ${msg.kind === "err" ? "text-red-700" : "text-green-700"}`}>
            {msg.text}
          </p>
        ) : null}
        <div className="md:col-span-2">
          <button type="submit" disabled={busy}
            className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-60">
            {busy ? "Adding…" : "Add partner"}
          </button>
        </div>
      </form>
    </section>
  );
}

function PartnerItem({ partner, onChanged }: { partner: PartnerRow; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({
    name: partner.name,
    payoutMethod: partner.payoutMethod,
    payoutEmail: partner.payoutEmail,
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const patch = async (body: Record<string, string>) => {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/admin/partners/${partner.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save.");
      setEditing(false);
      onChanged();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-lg border border-gray-200 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-gray-900">{partner.name}</span>
            <span className="rounded bg-blue-50 px-2 py-0.5 font-mono text-xs font-bold text-blue-700">
              {partner.code}
            </span>
            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${
              partner.status === "active" ? "bg-green-50 text-green-700" : "bg-gray-100 text-gray-600"}`}>
              {partner.status === "active" ? "Active" : "Paused"}
            </span>
          </div>
          <p className="mt-1 text-xs text-gray-500">
            Account {partner.accountEmail || "—"} · {methodLabel(partner.payoutMethod)} to {partner.payoutEmail}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-gray-700">Owed {cad(partner.owedCad)}</span>
          <button type="button" onClick={() => setEditing((v) => !v)}
            className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50">
            {editing ? "Cancel" : "Edit"}
          </button>
          <button type="button" disabled={busy}
            onClick={() => patch({ status: partner.status === "active" ? "paused" : "active" })}
            className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-60">
            {partner.status === "active" ? "Pause" : "Resume"}
          </button>
        </div>
      </div>
      {editing ? (
        <div className="mt-4 grid gap-3 md:grid-cols-3">
          <input className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none" value={form.name} aria-label="Display name"
            onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <select className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none" value={form.payoutMethod} aria-label="Payout method"
            onChange={(e) => setForm({ ...form, payoutMethod: e.target.value as PayoutMethod })}>
            <option value="etransfer">Interac e-Transfer</option>
            <option value="international">International transfer</option>
          </select>
          <input className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none" type="email" value={form.payoutEmail} aria-label="Payout email"
            onChange={(e) => setForm({ ...form, payoutEmail: e.target.value })} />
          <div className="md:col-span-3">
            <button type="button" disabled={busy} onClick={() => patch(form)}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-60">
              {busy ? "Saving…" : "Save"}
            </button>
          </div>
        </div>
      ) : null}
      {err ? <p role="alert" className="mt-2 text-sm text-red-700">{err}</p> : null}
    </div>
  );
}

function PayoutRow({ row, onPaid }: { row: DueRow; onPaid: () => void }) {
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const markPaid = async () => {
    if (!reference.trim()) {
      setErr("Enter the transfer reference first.");
      return;
    }
    if (!window.confirm(`Record ${cad(row.amountCad)} paid to ${row.name}?`)) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/admin/partner-payouts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ partnerId: row.partnerId, reference }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not record the payout.");
      onPaid();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-gray-200 p-4">
      <div className="min-w-[200px] flex-1">
        <p className="font-semibold text-gray-900">
          {row.name} <span className="font-mono text-xs text-blue-700">{row.code}</span>
        </p>
        <p className="text-xs text-gray-500">
          {methodLabel(row.payoutMethod)} to {row.payoutEmail} · {row.rows} rows
        </p>
      </div>
      <span className="text-lg font-bold text-gray-900">{cad(row.amountCad)}</span>
      <input className={`w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none max-w-[220px]`} placeholder="Transfer reference" value={reference}
        aria-label={`Transfer reference for ${row.name}`} onChange={(e) => setReference(e.target.value)} />
      <button type="button" disabled={busy} onClick={markPaid}
        className="rounded-lg bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-60">
        {busy ? "Saving…" : "Mark as Paid"}
      </button>
      {err ? <p role="alert" className="w-full text-sm text-red-700">{err}</p> : null}
    </div>
  );
}
