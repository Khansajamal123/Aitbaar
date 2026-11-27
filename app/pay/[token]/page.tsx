"use client";

import { Suspense, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useParams } from "next/navigation";
import { getSupabaseClient } from "@/lib/supabase";

type PublicPaymentDetails = {
  shop_name: string;
  customer_name: string;
  amount_due: number;
  bank_name: string | null;
  bank_account_title: string | null;
  bank_account_number: string | null;
  easypaisa_account_title: string | null;
  easypaisa_number: string | null;
};

const MAX_PROOF_BYTES = 5 * 1024 * 1024;
const PROOF_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "application/pdf": "pdf",
};

function formatRs(amount: number) {
  return `Rs. ${Number(amount).toLocaleString("en-PK")}`;
}

async function hashPaymentToken(token: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token)
  );
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export default function CustomerPaymentPage() {
  return (
    <Suspense
      fallback={
        <main className="app-shell auth-shell">
          <div className="auth-card">
            <div className="loading-card" role="status">
              <span className="loading-spinner" aria-hidden="true" />
              <p>Payment link load ho raha hai...</p>
            </div>
          </div>
        </main>
      }
    >
      <CustomerPaymentPageContent />
    </Suspense>
  );
}

function CustomerPaymentPageContent() {
  const { token } = useParams<{ token: string }>();
  const [{ client, configurationError }] = useState(() => {
    try {
      return { client: getSupabaseClient(), configurationError: "" };
    } catch (error) {
      return {
        client: null,
        configurationError:
          error instanceof Error ? error.message : "Payment portal configuration missing.",
      };
    }
  });
  const tokenIsValid = /^[0-9a-f]{64}$/i.test(token);
  const [details, setDetails] = useState<PublicPaymentDetails | null>(null);
  const [tokenHash, setTokenHash] = useState("");
  const [loading, setLoading] = useState(Boolean(client && tokenIsValid));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(configurationError);
  const [success, setSuccess] = useState(false);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<"bank" | "easypaisa">("easypaisa");
  const [reference, setReference] = useState("");
  const [slip, setSlip] = useState<File | null>(null);

  useEffect(() => {
    let active = true;
    if (!client || !tokenIsValid) return;

    void (async () => {
      try {
        const digest = await hashPaymentToken(token.toLowerCase());
        if (!active) return;
        setTokenHash(digest);
        const { data, error: lookupError } = await client.rpc(
          "lookup_public_payment_request",
          { p_token_hash: digest }
        );
        if (!active) return;
        if (lookupError) {
          setError(`Payment details load nahi huin: ${lookupError.message}`);
          return;
        }
        const record = (data as PublicPaymentDetails[] | null)?.[0];
        if (!record) {
          setError("Payment link expire ho gaya ya baaqi raqam ada ho chuki hai.");
          return;
        }
        setDetails(record);
        if (!record.easypaisa_number && record.bank_account_number) {
          setMethod("bank");
        }
      } catch (lookupError) {
        if (active) {
          setError(
            lookupError instanceof Error
              ? `Payment details load nahi huin: ${lookupError.message}`
              : "Payment details load nahi huin."
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [client, token, tokenIsValid]);

  async function submitProof(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!client || !details || submitting) return;
    const paymentAmount = Number(amount);
    const extension = slip ? PROOF_EXTENSIONS[slip.type] : undefined;
    if (!Number.isFinite(paymentAmount) || paymentAmount <= 0 || paymentAmount > Number(details.amount_due)) {
      setError(`Raqam 0 se bari aur baaqi ${formatRs(Number(details.amount_due))} se zyada na ho.`);
      return;
    }
    if (!slip || !extension || slip.size > MAX_PROOF_BYTES) {
      setError("JPG, PNG ya PDF slip (maximum 5 MB) select karein.");
      return;
    }

    setSubmitting(true);
    setError("");
    const path = `${tokenHash}/${crypto.randomUUID()}.${extension}`;
    const { error: uploadError } = await client.storage
      .from("payment-proofs")
      .upload(path, slip, { contentType: slip.type, upsert: false });
    if (uploadError) {
      setError(`Slip upload nahi hui: ${uploadError.message}`);
      setSubmitting(false);
      return;
    }

    const { error: submitError } = await client.rpc("submit_public_payment_proof", {
      p_token_hash: tokenHash,
      p_amount: paymentAmount,
      p_payment_method: method,
      p_storage_path: path,
      p_payment_reference: reference.trim() || null,
    });
    if (submitError) {
      const { error: cleanupError } = await client.storage
        .from("payment-proofs")
        .remove([path]);
      setError(
        `Slip submit nahi hui: ${submitError.message}` +
          (cleanupError ? ` File cleanup bhi fail hui: ${cleanupError.message}` : "")
      );
    } else {
      setSuccess(true);
      setAmount("");
      setReference("");
      setSlip(null);
    }
    setSubmitting(false);
  }

  const supportsBank = Boolean(details?.bank_account_number);
  const supportsEasypaisa = Boolean(details?.easypaisa_number);
  const displayedError =
    error ||
    (tokenIsValid ? "" : configurationError || "Payment link sahi nahi ya expire ho chuka hai.");

  return (
    <main className="app-shell auth-shell">
      <section className="customer-modal payment-portal-card">
        <div className="brand-lockup">
          <div className="brand-mark" aria-hidden="true">A</div>
          <div>
            <h1>Aitbaar</h1>
            <p>Mehfooz customer payment portal</p>
          </div>
        </div>
        {loading ? (
          <div className="loading-card" role="status">
            <span className="loading-spinner" aria-hidden="true" />
            <p>Payment link verify ho raha hai...</p>
          </div>
        ) : displayedError && !details ? (
          <div className="message-banner error-banner payment-portal-message" role="alert">
            <span className="message-icon" aria-hidden="true">!</span>
            <p>{displayedError}</p>
          </div>
        ) : details ? (
          <>
            <div className="payment-portal-intro">
              <p className="eyebrow">PAYMENT REQUEST</p>
              <h2>{details.shop_name}</h2>
              <p>Assalam o Alaikum {details.customer_name}, yeh aapka baaqi khata hai.</p>
            </div>
            <div className="payment-due-card">
              <span>Baaqi raqam</span>
              <strong>{formatRs(Number(details.amount_due))}</strong>
            </div>
            <div className="payment-accounts">
              {supportsBank && (
                <article className="payment-account-card">
                  <h3>Bank transfer</h3>
                  {details.bank_name && <p>{details.bank_name}</p>}
                  <p><span>Account title</span>{details.bank_account_title}</p>
                  <p><span>Account / IBAN</span><strong>{details.bank_account_number}</strong></p>
                </article>
              )}
              {supportsEasypaisa && (
                <article className="payment-account-card">
                  <h3>Easypaisa</h3>
                  <p><span>Account title</span>{details.easypaisa_account_title}</p>
                  <p><span>Account number</span><strong>{details.easypaisa_number}</strong></p>
                </article>
              )}
            </div>
            {success ? (
              <div className="message-banner success-banner payment-portal-message" role="status">
                <span className="message-icon" aria-hidden="true">✓</span>
                <p>Slip shopkeeper ko review ke liye bhej di gayi hai. Approve hone tak ledger update nahi hoga.</p>
              </div>
            ) : (
              <form className="settings-form" onSubmit={submitProof}>
                <div className="payment-portal-intro portal-upload-heading">
                  <h2>Payment slip bhejein</h2>
                  <p>Transfer ke baad receipt upload karein. Payment approve hone par hi record hogi.</p>
                </div>
                {error && (
                  <div className="message-banner error-banner" role="alert">
                    <span className="message-icon" aria-hidden="true">!</span>
                    <p>{error}</p>
                  </div>
                )}
                <label className="field-group">
                  <span className="field-label">Payment amount (Rs.)</span>
                  <input
                    className="text-input"
                    type="number"
                    min="1"
                    max={details.amount_due}
                    step="0.01"
                    value={amount}
                    onChange={(event) => setAmount(event.target.value)}
                    required
                  />
                </label>
                <label className="field-group">
                  <span className="field-label">Kis tareeqe se bheji?</span>
                  <select
                    className="text-input"
                    value={method}
                    onChange={(event) => setMethod(event.target.value as "bank" | "easypaisa")}
                    required
                  >
                    {supportsEasypaisa && <option value="easypaisa">Easypaisa</option>}
                    {supportsBank && <option value="bank">Bank transfer</option>}
                  </select>
                </label>
                <label className="field-group">
                  <span className="field-label">Transaction reference (optional)</span>
                  <input
                    className="text-input"
                    value={reference}
                    onChange={(event) => setReference(event.target.value)}
                    maxLength={100}
                  />
                </label>
                <label className="field-group">
                  <span className="field-label">Slip file (JPG, PNG, PDF · max 5 MB)</span>
                  <input
                    className="text-input"
                    type="file"
                    accept="image/jpeg,image/png,application/pdf"
                    onChange={(event) => setSlip(event.target.files?.[0] ?? null)}
                    required
                  />
                </label>
                <button type="submit" className="primary-button" disabled={submitting}>
                  {submitting ? "Slip upload ho rahi hai..." : "Payment proof submit karein"}
                </button>
              </form>
            )}
          </>
        ) : null}
        <p className="auth-footnote">
          Aitbaar payment transfer nahi karta. Account number verify karke apni payment app se bhejein.
        </p>
      </section>
    </main>
  );
}
