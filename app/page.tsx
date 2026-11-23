"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseClient } from "@/lib/supabase";
import { closestName, normalizePhone } from "@/lib/helpers";

type Entry = {
  customer: string;
  type: "udhaar" | "payment";
  amount: number;
  items?: string | null;
  confidence: number;
};
type Balance = {
  id: string;
  name: string;
  phone: string | null;
  credit_limit: number;
  balance: number;
  last_activity: string | null;
};

const MAX_SECONDS = 40;

export default function Home() {
  const [{ client: supabase, error: configurationError }] = useState(() => {
    try {
      return { client: getSupabaseClient(), error: "" };
    } catch (error) {
      return {
        client: null,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  });
  const [recording, setRecording] = useState(false);
  const [loading, setLoading] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [balances, setBalances] = useState<Balance[]>([]);
  const [trust, setTrust] = useState<Record<string, number | null>>({});
  const [error, setError] = useState(configurationError);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadBalances = useCallback(async (client: SupabaseClient) => {
    const [b, t] = await Promise.all([
      client
        .from("customer_balances")
        .select("*")
        .order("balance", { ascending: false }),
      client.from("customer_trust").select("id, trust_score"),
    ]);
    if (b.error) {
      setError("Ledger load nahi hua: " + b.error.message);
      return;
    }
    if (t.error) {
      setError("Trust scores load nahi huay: " + t.error.message);
      return;
    }
    setBalances((b.data as Balance[]) ?? []);
    const map: Record<string, number | null> = {};
    (t.data ?? []).forEach((r: { id: string; trust_score: number | null }) => {
      map[r.id] = r.trust_score === null ? null : Number(r.trust_score);
    });
    setTrust(map);
  }, []);

  useEffect(() => {
    if (!supabase) return;

    (async () => {
      const { data, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) {
        setError("Login nahi hua: " + sessionError.message);
        return;
      }
      if (!data.session) {
        const { error } = await supabase.auth.signInAnonymously();
        if (error) {
          setError("Login nahi hua: " + error.message);
          return;
        }
      }
      await loadBalances(supabase);
    })();
  }, [supabase, loadBalances]);

  async function startRecording() {
    setError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => chunksRef.current.push(e.data);
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType });
        await sendAudio(blob);
      };
      recorder.start();
      recorderRef.current = recorder;
      setRecording(true);
      timerRef.current = setTimeout(stopRecording, MAX_SECONDS * 1000);
    } catch {
      setError("Microphone permission denied");
    }
  }

  function stopRecording() {
    if (timerRef.current) clearTimeout(timerRef.current);
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
    setRecording(false);
  }

  async function sendAudio(blob: Blob) {
    setLoading(true);
    try {
      const form = new FormData();
      form.append("audio", blob);
      const res = await fetch("/api/voice", { method: "POST", body: form });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Something went wrong");
        return;
      }
      setTranscript(data.transcript);
      setEntries(data.entries);
    } catch {
      setError("Internet ka masla hai, dobara koshish karein");
    } finally {
      setLoading(false);
    }
  }

  function updateEntry(i: number, patch: Partial<Entry>) {
    setEntries((prev) => prev.map((x, idx) => (idx === i ? { ...x, ...patch } : x)));
  }

  async function saveEntry(i: number) {
    if (!supabase) return;
    const e = entries[i];
    const name = e.customer.trim();
    if (!name || !(e.amount > 0)) {
      setError("Naam aur amount durust likhein");
      return;
    }
    setError("");

    let customerId = balances.find((b) => b.name.toLowerCase() === name.toLowerCase())?.id;
    if (!customerId) {
      const { data, error } = await supabase
        .from("customers")
        .insert({ name })
        .select("id")
        .single();
      if (error || !data) {
        setError("Customer save nahi hua: " + (error?.message ?? ""));
        return;
      }
      customerId = data.id;
    }

    const { error } = await supabase.from("transactions").insert({
      customer_id: customerId,
      type: e.type,
      amount: e.amount,
      items: e.items ?? null,
      transcript,
    });
    if (error) {
      setError("Entry save nahi hui: " + error.message);
      return;
    }
    setEntries((prev) => prev.filter((_, idx) => idx !== i));
    await loadBalances(supabase);
  }

  async function addPhone(b: Balance) {
    if (!supabase) return;
    const input = window.prompt(`${b.name} ka WhatsApp number (03xx...)`);
    if (!input) return;
    const phone = normalizePhone(input);
    if (!phone) {
      setError("Number durust nahi (misal: 03001234567)");
      return;
    }
    const { error } = await supabase.from("customers").update({ phone }).eq("id", b.id);
    if (error) {
      setError("Number save nahi hua");
      return;
    }
    await loadBalances(supabase);
  }

  async function editLimit(b: Balance) {
    if (!supabase) return;
    const input = window.prompt(`${b.name} ki udhaar limit (Rs.)`, String(b.credit_limit));
    if (!input) return;
    const limit = Number(input);
    if (!(limit >= 0)) {
      setError("Limit durust nahi");
      return;
    }
    const { error } = await supabase
      .from("customers")
      .update({ credit_limit: limit })
      .eq("id", b.id);
    if (error) {
      setError("Limit save nahi hui");
      return;
    }
    await loadBalances(supabase);
  }

  function reminderLink(b: Balance) {
    const msg = `Assalam o Alaikum ${b.name}, aap ka Rs. ${b.balance} udhaar baaqi hai. Meherbani farma kar ada kar dein. Shukriya.`;
    const base = b.phone ? `https://wa.me/${b.phone}` : "https://wa.me/";
    return `${base}?text=${encodeURIComponent(msg)}`;
  }

  async function logReminder(b: Balance) {
    if (!supabase) return;
    await supabase.from("reminders").insert({ customer_id: b.id, amount: b.balance });
  }

  function limitWarning(e: Entry): string | null {
    if (e.type !== "udhaar") return null;
    const c = balances.find((b) => b.name.toLowerCase() === e.customer.trim().toLowerCase());
    if (!c) return null;
    const after = Number(c.balance) + Number(e.amount);
    if (after > Number(c.credit_limit)) {
      return `Dhyan: is se ${c.name} ka udhaar Rs. ${after.toLocaleString()} ho jayega, jabke limit Rs. ${Number(
        c.credit_limit
      ).toLocaleString()} hai`;
    }
    return null;
  }

  function trustBadge(score: number | null | undefined) {
    if (score === null || score === undefined) return null;
    const color =
      score >= 70 ? "text-emerald-600" : score >= 40 ? "text-orange-600" : "text-red-600";
    return <span className={`text-xs font-medium ${color}`}>Bharosa: {score}%</span>;
  }

  const total = balances.reduce((s, b) => s + Number(b.balance), 0);
  const names = balances.map((b) => b.name);

  return (
    <main className="mx-auto max-w-md p-4 space-y-5">
      <header className="text-center">
        <h1 className="text-3xl font-bold">Aitbaar AI</h1>
        <p className="text-sm text-gray-500">Trust, recorded.</p>
      </header>

      <button
        onClick={recording ? stopRecording : startRecording}
        disabled={loading}
        className={`w-full rounded-2xl py-6 text-xl font-semibold text-white ${
          recording ? "bg-red-600 animate-pulse" : "bg-emerald-600"
        }`}
      >
        {loading ? "Samajh raha hoon..." : recording ? "⏹ Stop" : "🎤 Bolein"}
      </button>

      {error && <p className="text-red-600 text-sm">{error}</p>}

      {transcript && (
        <p className="text-sm bg-gray-100 text-gray-900 rounded-lg p-3">Suna: {transcript}</p>
      )}

      {entries.map((e, i) => {
        const suggestion = closestName(e.customer, names);
        const warning = limitWarning(e);
        return (
          <div key={i} className="border rounded-xl p-4 space-y-2">
            <input
              value={e.customer}
              onChange={(ev) => updateEntry(i, { customer: ev.target.value })}
              className="w-full border rounded-lg px-3 py-2 bg-transparent font-semibold"
              placeholder="Customer ka naam"
            />
            {suggestion && (
              <button
                onClick={() => updateEntry(i, { customer: suggestion })}
                className="text-xs text-blue-600 underline"
              >
                Kya aap &quot;{suggestion}&quot; keh rahe hain?
              </button>
            )}
            <div className="flex gap-2">
              <input
                type="number"
                value={e.amount}
                onChange={(ev) => updateEntry(i, { amount: Number(ev.target.value) })}
                className="flex-1 border rounded-lg px-3 py-2 bg-transparent"
              />
              <select
                value={e.type}
                onChange={(ev) => updateEntry(i, { type: ev.target.value as Entry["type"] })}
                className="border rounded-lg px-3 py-2 bg-transparent"
              >
                <option value="udhaar">Udhaar</option>
                <option value="payment">Payment</option>
              </select>
            </div>
            {e.items && <p className="text-sm text-gray-500">{e.items}</p>}
            {e.confidence < 0.6 && (
              <p className="text-xs text-orange-600">Please double-check this entry</p>
            )}
            {warning && <p className="text-xs text-red-600">{warning}</p>}
            <div className="flex gap-2">
              <button
                onClick={() => saveEntry(i)}
                disabled={!supabase}
                className="flex-1 bg-emerald-600 text-white rounded-lg py-2"
              >
                ✔ Save
              </button>
              <button
                onClick={() => setEntries((p) => p.filter((_, idx) => idx !== i))}
                className="flex-1 bg-gray-200 text-gray-900 rounded-lg py-2"
              >
                ✖ Cancel
              </button>
            </div>
          </div>
        );
      })}

      <section>
        <h2 className="font-semibold mb-2">Total baaqi: Rs. {total.toLocaleString()}</h2>
        <div className="space-y-2">
          {balances.map((b) => (
            <div key={b.id} className="flex items-center justify-between border rounded-xl p-3">
              <div className="space-y-0.5">
                <p className="font-medium">{b.name}</p>
                <p className="text-sm text-gray-500">
                  Rs. {Number(b.balance).toLocaleString()} / {Number(b.credit_limit).toLocaleString()}
                </p>
                {trustBadge(trust[b.id])}
                <div className="flex gap-3">
                  <button
                    onClick={() => addPhone(b)}
                    disabled={!supabase}
                    className="text-xs text-blue-600 underline disabled:opacity-50"
                  >
                    {b.phone ? `📞 +${b.phone}` : "📞 Number add karein"}
                  </button>
                  <button
                    onClick={() => editLimit(b)}
                    disabled={!supabase}
                    className="text-xs text-blue-600 underline disabled:opacity-50"
                  >
                    Limit badlein
                  </button>
                </div>
              </div>
              {Number(b.balance) > 0 && (
                <a
                  href={reminderLink(b)}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => logReminder(b)}
                  className="text-sm bg-green-500 text-white rounded-lg px-3 py-2"
                >
                  WhatsApp yaad-dehani
                </a>
              )}
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}