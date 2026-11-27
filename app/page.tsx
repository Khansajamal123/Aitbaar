"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseClient } from "@/lib/supabase";
import { closestName, normalizePhone } from "@/lib/helpers";

type Entry = {
  customer: string;
  type: "udhaar" | "payment";
  amount: number;
  items?: string | null;
  confidence: number;
  due_at?: string | null;
};

type Balance = {
  id: string;
  name: string;
  phone: string | null;
  credit_limit: number;
  balance: number;
  last_activity: string | null;
};

type CustomerTrust = {
  score: number;
  profileCount: number;
  isOnTimeScore: boolean;
};

type CustomerTransaction = {
  id: number;
  type: "udhaar" | "payment";
  amount: number;
  items: string | null;
  created_at: string;
  due_at: string | null;
  payment_method: "cash" | "bank" | "easypaisa";
  payment_reference: string | null;
};

type PaymentMethod = CustomerTransaction["payment_method"];

type ShopUser = {
  id: string;
  email: string;
};

type AuthMode = "login" | "signup";

type PaymentSettings = {
  shop_id: string;
  shop_name: string;
  bank_name: string | null;
  bank_account_title: string | null;
  bank_account_number: string | null;
  easypaisa_account_title: string | null;
  easypaisa_number: string | null;
};

type PaymentSettingsDraft = {
  shop_name: string;
  bank_name: string;
  bank_account_title: string;
  bank_account_number: string;
  easypaisa_account_title: string;
  easypaisa_number: string;
};

type PaymentProof = {
  id: string;
  customer_id: string;
  amount: number;
  payment_method: "bank" | "easypaisa";
  payment_reference: string | null;
  storage_path: string;
  source: "customer_link" | "shopkeeper";
  submitted_at: string;
};

type ProofPreview = {
  name: string;
  url: string;
  contentType: string;
};

type PaymentLink = {
  customerName: string;
  url: string;
};

type BalanceFilter = "all" | "due" | "settled";

const MAX_SECONDS = 40;
const MAX_PROOF_BYTES = 5 * 1024 * 1024;
const PROOF_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "application/pdf": "pdf",
};

const EMPTY_PAYMENT_SETTINGS: PaymentSettingsDraft = {
  shop_name: "",
  bank_name: "",
  bank_account_title: "",
  bank_account_number: "",
  easypaisa_account_title: "",
  easypaisa_number: "",
};

function formatRs(amount: number) {
  const value = Number(amount);
  return `Rs. ${(Number.isFinite(value) ? value : 0).toLocaleString("en-PK")}`;
}

function databaseError(action: string, message: string) {
  if (/permission denied|row-level security|not authorized/i.test(message)) {
    return `${action}. Supabase mein shop-payment-portal.sql migration check karein.`;
  }
  return `${action}: ${message}`;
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

  const [authUser, setAuthUser] = useState<ShopUser | null>(null);
  const [authLoading, setAuthLoading] = useState(Boolean(supabase));
  const [accessReady, setAccessReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [authMode, setAuthMode] = useState<AuthMode>("login");
  const [claimRequired, setClaimRequired] = useState(false);
  const [claimFormOpen, setClaimFormOpen] = useState(false);
  const [claimCode, setClaimCode] = useState("");
  const [paymentSettings, setPaymentSettings] = useState<PaymentSettings | null>(null);
  const [settingsDraft, setSettingsDraft] =
    useState<PaymentSettingsDraft>(EMPTY_PAYMENT_SETTINGS);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [pendingProofs, setPendingProofs] = useState<PaymentProof[]>([]);
  const [reviewingProof, setReviewingProof] = useState<string | null>(null);
  const [proofPreview, setProofPreview] = useState<ProofPreview | null>(null);
  const [paymentLink, setPaymentLink] = useState<PaymentLink | null>(null);
  const [linkingCustomer, setLinkingCustomer] = useState<string | null>(null);
  const [uploadingForCustomer, setUploadingForCustomer] = useState<Balance | null>(null);
  const [ownerProofFile, setOwnerProofFile] = useState<File | null>(null);
  const [ownerProofAmount, setOwnerProofAmount] = useState("");
  const [ownerProofMethod, setOwnerProofMethod] =
    useState<"bank" | "easypaisa">("easypaisa");
  const [ownerProofReference, setOwnerProofReference] = useState("");
  const [savingOwnerProof, setSavingOwnerProof] = useState(false);
  const [recording, setRecording] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(MAX_SECONDS);
  const [processingAudio, setProcessingAudio] = useState(false);
  const [ledgerLoading, setLedgerLoading] = useState(Boolean(supabase));
  const [transcript, setTranscript] = useState("");
  const [hasProcessedAudio, setHasProcessedAudio] = useState(false);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [balances, setBalances] = useState<Balance[]>([]);
  const [trust, setTrust] = useState<Record<string, CustomerTrust>>({});
  const [error, setError] = useState(configurationError);
  const [notice, setNotice] = useState("");
  const [savingIndex, setSavingIndex] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<BalanceFilter>("all");
  const [editingCustomer, setEditingCustomer] = useState<Balance | null>(null);
  const [phoneInput, setPhoneInput] = useState("");
  const [limitInput, setLimitInput] = useState("");
  const [savingCustomer, setSavingCustomer] = useState(false);
  const [payingCustomer, setPayingCustomer] = useState<Balance | null>(null);
  const [paymentAmount, setPaymentAmount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("cash");
  const [paymentReference, setPaymentReference] = useState("");
  const [savingPayment, setSavingPayment] = useState(false);
  const [historyCustomer, setHistoryCustomer] = useState<Balance | null>(null);
  const [customerHistory, setCustomerHistory] = useState<CustomerTransaction[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const loadBalances = useCallback(async (client: SupabaseClient, shopId: string) => {
    setLedgerLoading(true);
    try {
      const balanceResult = await client
        .from("shop_customer_balances")
        .select("*")
        .eq("shop_id", shopId)
        .order("balance", { ascending: false });
      if (balanceResult.error) {
        setError(databaseError("Ledger load nahi hua", balanceResult.error.message));
        return false;
      }

      const trustMap: Record<string, CustomerTrust> = {};
      const trustResult = await client.rpc("lookup_shop_customer_phone_trust");
      if (trustResult.error) {
        setError(databaseError("Trust score load nahi hua", trustResult.error.message));
        return false;
      }
      (
        (trustResult.data as
          | { phone: string; trust_score: number | null; profile_count: number }[]
          | null) ?? []
      ).forEach((row) => {
        if (row.trust_score !== null) {
          trustMap[normalizePhone(row.phone) ?? row.phone] = {
            score: Number(row.trust_score),
            profileCount: Number(row.profile_count),
            isOnTimeScore: true,
          };
        }
      });

      setBalances((balanceResult.data as Balance[]) ?? []);
      setTrust(trustMap);
      setError("");
      return true;
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? `Ledger load nahi hua: ${loadError.message}`
          : "Ledger load nahi hua. Internet connection check karein."
      );
      return false;
    } finally {
      setLedgerLoading(false);
    }
  }, []);

  const loadPaymentSettings = useCallback(
    async (client: SupabaseClient, shopId: string) => {
      const { data, error: settingsError } = await client
        .from("shop_payment_settings")
        .select("*")
        .eq("shop_id", shopId)
        .maybeSingle();

      if (settingsError) {
        setError(databaseError("Payment details load nahi huay", settingsError.message));
        return false;
      }

      const settings = data as PaymentSettings | null;
      setPaymentSettings(settings);
      setSettingsDraft(
        settings
          ? {
              shop_name: settings.shop_name ?? "",
              bank_name: settings.bank_name ?? "",
              bank_account_title: settings.bank_account_title ?? "",
              bank_account_number: settings.bank_account_number ?? "",
              easypaisa_account_title: settings.easypaisa_account_title ?? "",
              easypaisa_number: settings.easypaisa_number ?? "",
            }
          : { ...EMPTY_PAYMENT_SETTINGS, shop_name: "Meri dukaan" }
      );
      return true;
    },
    []
  );

  const loadPendingProofs = useCallback(
    async (client: SupabaseClient, shopId: string) => {
      const { data, error: proofsError } = await client
        .from("payment_proofs")
        .select(
          "id, customer_id, amount, payment_method, payment_reference, storage_path, source, submitted_at"
        )
        .eq("shop_id", shopId)
        .eq("status", "pending")
        .order("submitted_at", { ascending: false });

      if (proofsError) {
        setError(databaseError("Payment slips load nahi huin", proofsError.message));
        return false;
      }

      setPendingProofs((data as PaymentProof[]) ?? []);
      return true;
    },
    []
  );

  useEffect(() => {
    let active = true;
    if (!supabase) return;

    void (async () => {
      try {
        const { data, error: sessionError } = await supabase.auth.getSession();
        if (sessionError) {
          setError(`Login nahi hua: ${sessionError.message}`);
          return;
        }

        const user = data.session?.user;
        if (user?.is_anonymous || (user && !user.email)) {
          const { error: signOutError } = await supabase.auth.signOut();
          if (signOutError) {
            setError(`Purana guest session band nahi hua: ${signOutError.message}`);
            return;
          }
        } else if (user?.email) {
          setAuthUser({ id: user.id, email: user.email });
        }
      } catch (authError) {
        setError(
          authError instanceof Error
            ? `Login nahi hua: ${authError.message}`
            : "Login nahi hua. Internet connection check karein."
        );
      } finally {
        if (active) setAuthLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [supabase]);

  useEffect(() => {
    if (!supabase || !authUser) return;

    let active = true;
    void (async () => {
      const { data: claimStatus, error: claimStatusError } = await supabase.rpc(
        "legacy_ledger_claim_status"
      );
      if (!active) return;
      if (claimStatusError) {
        setError(
          /legacy_ledger_claim_status|schema cache/i.test(claimStatusError.message)
            ? "Supabase mein updated shop-payment-portal.sql migration run karein; us ke baad page refresh karein."
            : databaseError("Ledger access check nahi hua", claimStatusError.message)
        );
        setAccessReady(true);
        setLedgerLoading(false);
        return;
      }
      if (claimStatus) {
        const { data: shopSettings, error: shopSettingsError } = await supabase
          .from("shop_payment_settings")
          .select("shop_id")
          .eq("shop_id", authUser.id)
          .maybeSingle();
        if (!active) return;
        if (shopSettingsError) {
          setError(databaseError("Shop setup check nahi hua", shopSettingsError.message));
          setAccessReady(true);
          setLedgerLoading(false);
          return;
        }
        if (!shopSettings) {
          setClaimRequired(true);
          setAccessReady(true);
          setLedgerLoading(false);
          return;
        }

        setClaimRequired(false);
        await Promise.all([
          loadBalances(supabase, authUser.id),
          loadPaymentSettings(supabase, authUser.id),
          loadPendingProofs(supabase, authUser.id),
        ]);
        if (active) setAccessReady(true);
        return;
      }

      setClaimRequired(false);
      await Promise.all([
        loadBalances(supabase, authUser.id),
        loadPaymentSettings(supabase, authUser.id),
        loadPendingProofs(supabase, authUser.id),
      ]);
      if (active) setAccessReady(true);
    })().catch((loadError: unknown) => {
      if (!active) return;
      setError(
        loadError instanceof Error
          ? `Shop load nahi hui: ${loadError.message}`
          : "Shop load nahi hui. Dobara koshish karein."
      );
      setLedgerLoading(false);
      setAccessReady(true);
    });

    return () => {
      active = false;
    };
  }, [
    supabase,
    authUser,
    loadBalances,
    loadPaymentSettings,
    loadPendingProofs,
  ]);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (countdownRef.current) clearInterval(countdownRef.current);
      streamRef.current?.getTracks().forEach((track) => track.stop());
    },
    []
  );

  async function sendAudio(blob: Blob) {
    setProcessingAudio(true);
    setError("");
    setNotice("");
    try {
      const form = new FormData();
      form.append("audio", blob, "recording.webm");
      const response = await fetch("/api/voice", { method: "POST", body: form });
      let data: {
        error?: string;
        transcript?: string;
        entries?: Entry[];
      };

      try {
        data = await response.json();
      } catch {
        setError("Audio ka jawab samajh nahi aaya. Dobara record karke dekhein.");
        return;
      }

      if (!response.ok) {
        if (response.status === 503) {
          setError("AI abhi masroof hai. Thori der baad dobara koshish karein.");
        } else if (response.status === 413) {
          setError("Recording lambi ho gayi. Chhota voice note record karein.");
        } else if (data.error?.includes("Could not understand audio")) {
          setError("Audio samajh nahi aayi. Saaf aur qareeb se bol kar dobara try karein.");
        } else {
          setError(data.error || "Audio process nahi hui. Dobara koshish karein.");
        }
        return;
      }

      setTranscript(data.transcript ?? "");
      setEntries(data.entries ?? []);
      setHasProcessedAudio(true);
    } catch {
      setError("Internet ka masla lag raha hai. Connection check karke dobara try karein.");
    } finally {
      setProcessingAudio(false);
    }
  }

  function stopRecording() {
    if (timerRef.current) clearTimeout(timerRef.current);
    if (countdownRef.current) clearInterval(countdownRef.current);
    timerRef.current = null;
    countdownRef.current = null;
    setRecording(false);
    if (recorderRef.current?.state === "recording") {
      recorderRef.current.stop();
    }
  }

  async function startRecording() {
    setError("");
    setNotice("");
    setTranscript("");
    setHasProcessedAudio(false);

    if (entries.length > 0) {
      setError("Pehle neeche wali entry Save ya Cancel karein, phir nayi recording karein.");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Is browser mein audio recording support nahi hai. Chrome ya Safari mein khol kar dekhein.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        recorderRef.current = null;
        if (chunksRef.current.length === 0) {
          setError("Awaaz record nahi hui. Mic permission check karke dobara try karein.");
          return;
        }
        const blob = new Blob(chunksRef.current, {
          type: recorder.mimeType || "audio/webm",
        });
        await sendAudio(blob);
      };

      recorder.start();
      recorderRef.current = recorder;
      setSecondsLeft(MAX_SECONDS);
      setRecording(true);
      countdownRef.current = setInterval(
        () => setSecondsLeft((seconds) => Math.max(0, seconds - 1)),
        1000
      );
      timerRef.current = setTimeout(stopRecording, MAX_SECONDS * 1000);
    } catch (recordingError) {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (countdownRef.current) clearInterval(countdownRef.current);
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      recorderRef.current = null;
      setRecording(false);
      const name =
        recordingError instanceof DOMException ? recordingError.name : "";
      setError(
        name === "NotAllowedError" || name === "SecurityError"
          ? "Mic ki permission allow karein, phir dobara Bolein dabayein."
          : "Mic nahi chal raha. Browser permission aur device check karein."
      );
    }
  }

  function updateEntry(index: number, patch: Partial<Entry>) {
    setEntries((current) =>
      current.map((entry, entryIndex) =>
        entryIndex === index ? { ...entry, ...patch } : entry
      )
    );
  }

  async function saveEntry(index: number) {
    if (!supabase || savingIndex !== null) return;
    const entry = entries[index];
    if (!entry) return;

    const customerName = entry.customer.trim();
    if (!customerName || !Number.isFinite(entry.amount) || entry.amount <= 0) {
      setError("Customer ka naam aur 0 se bari raqam likhein.");
      return;
    }

    setError("");
    setNotice("");
    setSavingIndex(index);
    try {
      let customerId = balances.find(
        (balance) => balance.name.toLowerCase() === customerName.toLowerCase()
      )?.id;

      if (!customerId) {
        const { data, error: customerError } = await supabase
          .from("customers")
          .insert({ name: customerName, shop_id: authUser?.id })
          .select("id")
          .single();
        if (customerError || !data) {
          setError(
            databaseError(
              "Customer save nahi hua",
              customerError?.message ?? "Dobara koshish karein."
            )
          );
          return;
        }
        customerId = data.id;
      }

      const { error: transactionError } = await supabase
        .from("transactions")
        .insert({
          customer_id: customerId,
          shop_id: authUser?.id,
          type: entry.type,
          amount: entry.amount,
          items: entry.items ?? null,
          due_at: entry.type === "udhaar" ? entry.due_at || null : null,
          transcript,
        });
      if (transactionError) {
        setError(databaseError("Entry save nahi hui", transactionError.message));
        return;
      }

      setEntries((current) => current.filter((_, entryIndex) => entryIndex !== index));
      setNotice(`${customerName} ki ${formatRs(entry.amount)} ki entry save ho gayi.`);
      if (entries.length === 1) {
        setTranscript("");
        setHasProcessedAudio(false);
      }
      if (authUser) await loadBalances(supabase, authUser.id);
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? `Entry save nahi hui: ${saveError.message}`
          : "Entry save nahi hui. Dobara koshish karein."
      );
    } finally {
      setSavingIndex(null);
    }
  }

  function openCustomerEditor(balance: Balance) {
    setEditingCustomer(balance);
    setPhoneInput(balance.phone ? `0${balance.phone.replace(/\D/g, "").slice(-10)}` : "");
    setLimitInput(String(balance.credit_limit));
    setError("");
    setNotice("");
  }

  async function saveCustomerDetails(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || !editingCustomer || savingCustomer) return;

    const trimmedPhone = phoneInput.trim();
    const phone = trimmedPhone ? normalizePhone(trimmedPhone) : null;
    if (trimmedPhone && !phone) {
      setError("Pakistan ka valid mobile number likhein, misal: 03001234567.");
      return;
    }

    const limit = Number(limitInput);
    if (!Number.isFinite(limit) || limit < 0) {
      setError("Credit limit 0 ya us se zyada honi chahiye.");
      return;
    }

    setSavingCustomer(true);
    setError("");
    setNotice("");
    try {
      const { error: updateError } = await supabase
        .from("customers")
        .update({ phone, credit_limit: limit })
        .eq("id", editingCustomer.id)
        .eq("shop_id", authUser?.id);

      if (updateError) {
        setError(databaseError("Customer ki details update nahi huin", updateError.message));
        return;
      }

      setEditingCustomer(null);
      setNotice(`${editingCustomer.name} ki details update ho gayin.`);
      if (authUser) await loadBalances(supabase, authUser.id);
    } catch (updateError) {
      setError(
        updateError instanceof Error
          ? `Details update nahi huin: ${updateError.message}`
          : "Details update nahi huin. Dobara koshish karein."
      );
    } finally {
      setSavingCustomer(false);
    }
  }

  function openPaymentForm(balance: Balance) {
    setPayingCustomer(balance);
    setPaymentAmount("");
    setPaymentMethod("cash");
    setPaymentReference("");
    setError("");
    setNotice("");
  }

  async function saveInstallmentPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || !payingCustomer || savingPayment) return;

    const amount = Number(paymentAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("Qist ki raqam 0 se zyada honi chahiye.");
      return;
    }
    if (amount > Number(payingCustomer.balance)) {
      setError(`Qist baaqi raqam ${formatRs(payingCustomer.balance)} se zyada nahi ho sakti.`);
      return;
    }

    setSavingPayment(true);
    setError("");
    setNotice("");
    try {
      const { error: paymentError } = await supabase.from("transactions").insert({
        customer_id: payingCustomer.id,
        shop_id: authUser?.id,
        type: "payment",
        amount,
        items: null,
        payment_method: paymentMethod,
        payment_reference: paymentReference.trim() || null,
        transcript: null,
      });

      if (paymentError) {
        setError(databaseError("Qist save nahi hui", paymentError.message));
        return;
      }

      const customerName = payingCustomer.name;
      setPayingCustomer(null);
      setPaymentAmount("");
      setPaymentReference("");
      setNotice(`${customerName} ki ${formatRs(amount)} ki qist record ho gayi.`);
      if (authUser) await loadBalances(supabase, authUser.id);
    } catch (paymentError) {
      setError(
        paymentError instanceof Error
          ? `Qist save nahi hui: ${paymentError.message}`
          : "Qist save nahi hui. Dobara koshish karein."
      );
    } finally {
      setSavingPayment(false);
    }
  }

  async function openCustomerHistory(balance: Balance) {
    setHistoryCustomer(balance);
    setCustomerHistory([]);
    setHistoryLoading(true);
    setError("");
    if (!supabase) {
      setError("Ledger connect nahi hai, is liye history load nahi ho sakti.");
      setHistoryLoading(false);
      return;
    }

    try {
      const { data, error: historyError } = await supabase
        .from("transactions")
        .select(
          "id, type, amount, items, created_at, due_at, payment_method, payment_reference"
        )
        .eq("customer_id", balance.id)
        .eq("shop_id", authUser?.id)
        .order("created_at", { ascending: false });

      if (historyError) {
        setError(databaseError("History load nahi hui", historyError.message));
        return;
      }
      setCustomerHistory((data as CustomerTransaction[]) ?? []);
    } catch (historyError) {
      setError(
        historyError instanceof Error
          ? `History load nahi hui: ${historyError.message}`
          : "History load nahi hui. Dobara koshish karein."
      );
    } finally {
      setHistoryLoading(false);
    }
  }

  function reminderLink(balance: Balance) {
    const message = `Assalam o Alaikum ${balance.name}, aap ka ${formatRs(
      balance.balance
    )} udhaar baaqi hai. Meherbani farma kar ada kar dein. Shukriya.`;
    const base = balance.phone ? `https://wa.me/${balance.phone}` : "https://wa.me/";
    return `${base}?text=${encodeURIComponent(message)}`;
  }

  async function logReminder(balance: Balance) {
    if (!supabase) return;
    const { error: reminderError } = await supabase.from("reminders").insert({
      customer_id: balance.id,
      shop_id: authUser?.id,
      amount: balance.balance,
    });
    if (reminderError) {
      setError(databaseError("Reminder record nahi hua", reminderError.message));
    }
  }

  async function submitEmailAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || authBusy) return;
    const email = loginEmail.trim().toLowerCase();
    if (!email || !loginPassword) {
      setError("Email aur password dono likhein.");
      return;
    }
    if (authMode === "signup" && loginPassword !== confirmPassword) {
      setError("Password aur confirm password match nahi karte.");
      return;
    }

    setAuthBusy(true);
    setError("");
    setNotice("");
    try {
      if (authMode === "signup") {
        const { data, error: signupError } = await supabase.auth.signUp({
          email,
          password: loginPassword,
          options: { emailRedirectTo: window.location.origin },
        });
        if (signupError) {
          setError(`Account create nahi hua: ${signupError.message}`);
        } else if (!data.user?.email) {
          setError("Supabase se account confirmation nahi mili. Dobara koshish karein.");
        } else if (data.session) {
          setAccessReady(false);
          setLedgerLoading(true);
          setClaimRequired(false);
          setAuthUser({ id: data.user.id, email: data.user.email });
          setLoginPassword("");
          setConfirmPassword("");
          setNotice("Aapka shop account create ho gaya.");
        } else {
          setLoginPassword("");
          setConfirmPassword("");
          setAuthMode("login");
          setNotice("Account ban gaya. Email confirmation link khol kar phir login karein.");
        }
      } else {
        const { data, error: loginError } = await supabase.auth.signInWithPassword({
          email,
          password: loginPassword,
        });
        if (loginError) {
          setError(`Login nahi hua: ${loginError.message}`);
        } else if (!data.user?.email) {
          setError("Email login wala account nahi mila.");
        } else {
          setAccessReady(false);
          setLedgerLoading(true);
          setClaimRequired(false);
          setAuthUser({ id: data.user.id, email: data.user.email });
          setLoginPassword("");
          setConfirmPassword("");
          setNotice("Aap secure taur par login ho gaye.");
        }
      }
    } catch (authError) {
      setError(
        authError instanceof Error
          ? `Authentication nahi hui: ${authError.message}`
          : "Authentication nahi hui. Internet connection check karein."
      );
    } finally {
      setAuthBusy(false);
    }
  }

  async function signInWithGoogle() {
    if (!supabase || authBusy) return;
    setAuthBusy(true);
    setError("");
    setNotice("");
    try {
      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: window.location.origin },
      });
      if (oauthError) {
        setError(`Google login nahi hua: ${oauthError.message}`);
        setAuthBusy(false);
      }
    } catch (oauthError) {
      setError(
        oauthError instanceof Error
          ? `Google login nahi hua: ${oauthError.message}`
          : "Google login nahi hua. Dobara koshish karein."
      );
      setAuthBusy(false);
    }
  }

  async function signOut() {
    if (!supabase || authBusy) return;
    setAuthBusy(true);
    const { error: signOutError } = await supabase.auth.signOut();
    if (signOutError) {
      setError(`Logout nahi hua: ${signOutError.message}`);
    } else {
      setAuthUser(null);
      setBalances([]);
      setPendingProofs([]);
      setPaymentSettings(null);
      setAccessReady(false);
      setClaimRequired(false);
      setLedgerLoading(false);
      setError("");
      setNotice("");
      setLoginPassword("");
      setConfirmPassword("");
      setClaimFormOpen(false);
    }
    setAuthBusy(false);
  }

  async function claimLegacyLedger(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || !authUser || authBusy) return;
    const code = claimCode.trim().replace(/\s/g, "");
    if (!/^[0-9a-f]{64}$/i.test(code)) {
      setError("Admin se mila hua 64-character claim code sahi se likhein.");
      return;
    }

    setAuthBusy(true);
    setError("");
    const { error: claimError } = await supabase.rpc("claim_legacy_ledger", {
      p_claim_code: code,
    });
    if (claimError) {
      setError(`Purana khata claim nahi hua: ${claimError.message}`);
      setAuthBusy(false);
      return;
    }

    setClaimCode("");
    setClaimFormOpen(false);
    setClaimRequired(false);
    setNotice("Purana shared ledger aapki shop mein migrate ho gaya.");
    await Promise.all([
      loadBalances(supabase, authUser.id),
      loadPaymentSettings(supabase, authUser.id),
      loadPendingProofs(supabase, authUser.id),
    ]);
    setAccessReady(true);
    setAuthBusy(false);
  }

  async function startNewShop() {
    if (!supabase || !authUser || authBusy) return;
    setAuthBusy(true);
    setError("");
    setNotice("");

    const { error: shopError } = await supabase
      .from("shop_payment_settings")
      .insert({ shop_id: authUser.id });
    if (shopError) {
      setError(databaseError("Nayi shop setup nahi hui", shopError.message));
      setAuthBusy(false);
      return;
    }

    setClaimRequired(false);
    setClaimFormOpen(false);
    setLedgerLoading(true);
    const loaded = await Promise.all([
      loadBalances(supabase, authUser.id),
      loadPaymentSettings(supabase, authUser.id),
      loadPendingProofs(supabase, authUser.id),
    ]);
    if (loaded.every(Boolean)) {
      setNotice("Aapki nayi shop tayar hai. Purane shared ledger ka code zaroori nahi.");
    }
    setAuthBusy(false);
  }

  async function savePaymentSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || !authUser || savingSettings) return;
    const draft = {
      shop_name: settingsDraft.shop_name.trim(),
      bank_name: settingsDraft.bank_name.trim(),
      bank_account_title: settingsDraft.bank_account_title.trim(),
      bank_account_number: settingsDraft.bank_account_number.trim(),
      easypaisa_account_title: settingsDraft.easypaisa_account_title.trim(),
      easypaisa_number: settingsDraft.easypaisa_number.trim(),
    };
    const bankPartial = Boolean(draft.bank_name || draft.bank_account_title || draft.bank_account_number);
    const easypaisaPartial = Boolean(draft.easypaisa_account_title || draft.easypaisa_number);
    if (!draft.shop_name) {
      setError("Shop ka naam likhein.");
      return;
    }
    if (
      (bankPartial && !(draft.bank_name && draft.bank_account_title && draft.bank_account_number)) ||
      (easypaisaPartial && !(draft.easypaisa_account_title && draft.easypaisa_number))
    ) {
      setError("Bank aur Easypaisa ke account title aur number tamam likhna zaroori hai.");
      return;
    }
    if (!draft.bank_account_number && !draft.easypaisa_number) {
      setError("Kam az kam bank ya Easypaisa account details set karein.");
      return;
    }

    setSavingSettings(true);
    setError("");
    const { data, error: saveError } = await supabase
      .from("shop_payment_settings")
      .upsert(
        {
          shop_id: authUser.id,
          shop_name: draft.shop_name,
          bank_name: draft.bank_name || null,
          bank_account_title: draft.bank_account_title || null,
          bank_account_number: draft.bank_account_number || null,
          easypaisa_account_title: draft.easypaisa_account_title || null,
          easypaisa_number: draft.easypaisa_number || null,
        },
        { onConflict: "shop_id" }
      )
      .select("*")
      .single();
    if (saveError || !data) {
      setError(databaseError("Payment details save nahi huay", saveError?.message ?? "Record missing."));
    } else {
      setPaymentSettings(data as PaymentSettings);
      setSettingsOpen(false);
      setNotice("Shop aur payment account details save ho gayin.");
    }
    setSavingSettings(false);
  }

  async function createPaymentLink(balance: Balance) {
    if (!supabase || !authUser || linkingCustomer) return;
    if (!paymentSettings || (!paymentSettings.bank_account_number && !paymentSettings.easypaisa_number)) {
      setError("Payment link se pehle Settings mein bank ya Easypaisa account add karein.");
      setSettingsOpen(true);
      return;
    }

    setLinkingCustomer(balance.id);
    setError("");
    const randomBytes = crypto.getRandomValues(new Uint8Array(32));
    const token = Array.from(randomBytes)
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
    const tokenHash = await hashPaymentToken(token);
    const { error: linkError } = await supabase.from("payment_requests").insert({
      shop_id: authUser.id,
      customer_id: balance.id,
      token_hash: tokenHash,
    });
    if (linkError) {
      setError(databaseError("Payment link nahi bana", linkError.message));
    } else {
      const url = `${window.location.origin}/pay/${token}`;
      setPaymentLink({ customerName: balance.name, url });
    }
    setLinkingCustomer(null);
  }

  async function openProofPreview(proof: PaymentProof) {
    if (!supabase) return;
    const { data, error: urlError } = await supabase.storage
      .from("payment-proofs")
      .createSignedUrl(proof.storage_path, 60);
    if (urlError || !data?.signedUrl) {
      setError(`Slip preview nahi khula: ${urlError?.message ?? "Signed URL missing."}`);
      return;
    }
    setProofPreview({
      name: balances.find((balance) => balance.id === proof.customer_id)?.name ?? "Customer",
      url: data.signedUrl,
      contentType: proof.storage_path.toLowerCase().endsWith(".pdf")
        ? "application/pdf"
        : "image",
    });
  }

  async function reviewPaymentProof(proof: PaymentProof, status: "approved" | "rejected") {
    if (!supabase || !authUser || reviewingProof) return;
    setReviewingProof(proof.id);
    setError("");
    const { data: reviewedProof, error: reviewError } = await supabase
      .from("payment_proofs")
      .update({ status })
      .eq("id", proof.id)
      .eq("shop_id", authUser.id)
      .eq("status", "pending")
      .select("id")
      .maybeSingle();
    if (reviewError) {
      setError(databaseError("Slip review nahi hui", reviewError.message));
    } else if (!reviewedProof) {
      setError("Slip pehle hi review ho chuki hai ya ab available nahi.");
    } else {
      const customerName =
        balances.find((balance) => balance.id === proof.customer_id)?.name ?? "Customer";
      setNotice(
        status === "approved"
          ? `${customerName} ki ${formatRs(proof.amount)} payment approve aur ledger mein record ho gayi.`
          : `${customerName} ki slip reject kar di gayi.`
      );
      await Promise.all([
        loadBalances(supabase, authUser.id),
        loadPendingProofs(supabase, authUser.id),
      ]);
    }
    setReviewingProof(null);
  }

  async function copyPaymentLink() {
    if (!paymentLink) return;
    try {
      await navigator.clipboard.writeText(paymentLink.url);
      setNotice("Payment link copy ho gaya; customer ke saath share karein.");
    } catch (copyError) {
      const input = document.querySelector<HTMLInputElement>(".payment-link-field");
      if (input) {
        input.focus();
        input.select();
      }

      let copied = false;
      try {
        copied = document.execCommand("copy");
      } catch {
        copied = false;
      }

      if (copied) {
        setNotice("Payment link copy ho gaya; customer ke saath share karein.");
      } else {
        setError(
          copyError instanceof Error
            ? `Browser ne automatic copy allow nahi ki. Link select kar diya hai—Ctrl+C dabayein. (${copyError.message})`
            : "Browser ne automatic copy allow nahi ki. Link select kar diya hai—Ctrl+C dabayein."
        );
      }
    }
  }

  async function saveShopkeeperProof(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || !authUser || !uploadingForCustomer || savingOwnerProof) return;
    const amount = Number(ownerProofAmount);
    const file = ownerProofFile;
    const extension = file ? PROOF_EXTENSIONS[file.type] : undefined;
    if (!Number.isFinite(amount) || amount <= 0 || amount > uploadingForCustomer.balance) {
      setError(`Raqam 0 se bari aur baaqi ${formatRs(uploadingForCustomer.balance)} se zyada na ho.`);
      return;
    }
    if (!file || !extension || file.size > MAX_PROOF_BYTES) {
      setError("JPG, PNG ya PDF slip (maximum 5 MB) select karein.");
      return;
    }

    setSavingOwnerProof(true);
    setError("");
    const path = `${authUser.id}/${crypto.randomUUID()}.${extension}`;
    const { error: uploadError } = await supabase.storage
      .from("payment-proofs")
      .upload(path, file, { contentType: file.type, upsert: false });
    if (uploadError) {
      setError(`Slip upload nahi hui: ${uploadError.message}`);
      setSavingOwnerProof(false);
      return;
    }

    const { error: proofError } = await supabase.from("payment_proofs").insert({
      shop_id: authUser.id,
      customer_id: uploadingForCustomer.id,
      amount,
      payment_method: ownerProofMethod,
      payment_reference: ownerProofReference.trim() || null,
      storage_path: path,
      source: "shopkeeper",
    });
    if (proofError) {
      const { error: cleanupError } = await supabase.storage.from("payment-proofs").remove([path]);
      setError(
        databaseError("Slip record nahi hui", proofError.message) +
          (cleanupError ? ` Orphan file cleanup bhi fail hui: ${cleanupError.message}` : "")
      );
    } else {
      setNotice("Slip upload ho gayi; approve karne par hi payment ledger mein lagegi.");
      setUploadingForCustomer(null);
      setOwnerProofFile(null);
      setOwnerProofAmount("");
      setOwnerProofReference("");
      await loadPendingProofs(supabase, authUser.id);
    }
    setSavingOwnerProof(false);
  }

  function limitWarning(entry: Entry) {
    if (entry.type !== "udhaar") return "";
    const customer = balances.find(
      (balance) => balance.name.toLowerCase() === entry.customer.trim().toLowerCase()
    );
    if (!customer || entry.amount <= 0) return "";
    const projectedBalance = Number(customer.balance) + Number(entry.amount);
    if (projectedBalance <= Number(customer.credit_limit)) return "";
    return `${customer.name} ka baqaya ${formatRs(
      projectedBalance
    )} ho jayega—unki limit ${formatRs(customer.credit_limit)} hai.`;
  }

  const total = balances.reduce((sum, balance) => sum + Number(balance.balance || 0), 0);
  const dueCount = balances.filter((balance) => Number(balance.balance) > 0).length;
  const customerNames = balances.map((balance) => balance.name);
  const visibleBalances = balances.filter((balance) => {
    const matchesSearch =
      balance.name.toLowerCase().includes(search.trim().toLowerCase()) ||
      (balance.phone ?? "").includes(search.trim());
    const amount = Number(balance.balance);
    const matchesFilter =
      filter === "all" || (filter === "due" ? amount > 0 : amount <= 0);
    return matchesSearch && matchesFilter;
  });

  if (!supabase || authLoading) {
    return (
      <main className="app-shell auth-shell">
        <div className="auth-card">
          <div className="brand-lockup">
            <div className="brand-mark" aria-hidden="true">A</div>
            <div>
              <h1>Aitbaar</h1>
              <p>Aapka digital udhaar khata</p>
            </div>
          </div>
          {configurationError ? (
            <div className="message-banner error-banner" role="alert">
              <span className="message-icon" aria-hidden="true">!</span>
              <p>{configurationError}</p>
            </div>
          ) : (
            <div className="loading-card" role="status">
              <span className="loading-spinner" aria-hidden="true" />
              <p>Secure shop session check ho raha hai...</p>
            </div>
          )}
        </div>
      </main>
    );
  }

  if (!authUser) {
    return (
      <main className="app-shell auth-shell">
        <section className="auth-card">
          <div className="brand-lockup">
            <div className="brand-mark" aria-hidden="true">A</div>
            <div>
              <h1>Aitbaar</h1>
              <p>Har shop ka apna mehfooz khata</p>
            </div>
          </div>
          <div className="auth-intro">
            <p className="eyebrow">SHOPKEEPER LOGIN</p>
            <h2>{authMode === "signup" ? "Apni shop ka account banayein" : "Apni shop mein login karein"}</h2>
            <p>
              {authMode === "signup"
                ? "Account app mein banayein—Supabase dashboard kholne ki zarurat nahi."
                : "Google ya email/password se apne ledger mein login karein."}
            </p>
          </div>
          {error && (
            <div className="message-banner error-banner" role="alert">
              <span className="message-icon" aria-hidden="true">!</span>
              <p>{error}</p>
            </div>
          )}
          {notice && (
            <div className="message-banner success-banner" role="status">
              <span className="message-icon" aria-hidden="true">✓</span>
              <p>{notice}</p>
            </div>
          )}
          <button
            type="button"
            className="secondary-button google-auth-button"
            onClick={() => void signInWithGoogle()}
            disabled={authBusy}
          >
            <span className="google-mark" aria-hidden="true">G</span>
            {authBusy
              ? "Google khul raha hai..."
              : authMode === "signup"
                ? "Google se account banayein / login karein"
                : "Continue with Google"}
          </button>
          <div className="auth-divider"><span>ya email se</span></div>
          <form className="auth-form" onSubmit={submitEmailAuth}>
            <label className="field-group">
              <span className="field-label">Shopkeeper email</span>
              <input
                className="text-input"
                type="email"
                autoComplete="username"
                value={loginEmail}
                onChange={(event) => setLoginEmail(event.target.value)}
                placeholder="name@example.com"
                required
              />
            </label>
            <label className="field-group">
              <span className="field-label">Password</span>
              <input
                className="text-input"
                type="password"
                autoComplete={authMode === "signup" ? "new-password" : "current-password"}
                value={loginPassword}
                onChange={(event) => setLoginPassword(event.target.value)}
                minLength={8}
                required
              />
            </label>
            {authMode === "signup" && (
              <label className="field-group">
                <span className="field-label">Confirm password</span>
                <input
                  className="text-input"
                  type="password"
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  minLength={8}
                  required
                />
              </label>
            )}
            <button type="submit" className="primary-button" disabled={authBusy}>
              {authBusy
                ? authMode === "signup" ? "Account ban raha hai..." : "Login ho raha hai..."
                : authMode === "signup" ? "Shop account banayein" : "Email se login karein"}
            </button>
          </form>
          <p className="auth-footnote">
            {authMode === "signup"
              ? "Email account ko confirmation link se verify karna ho sakta hai. Confirmation ke baad isi email aur password se login karein."
              : "Nayi shop? Neeche account banane ka option hai."}
          </p>
          <button
            type="button"
            className="text-button auth-mode-toggle"
            onClick={() => {
              setAuthMode((mode) => mode === "login" ? "signup" : "login");
              setLoginPassword("");
              setConfirmPassword("");
              setError("");
              setNotice("");
            }}
          >
            {authMode === "signup" ? "Pehle se account hai? Login karein" : "Nayi shop? Account banayein"}
          </button>
        </section>
      </main>
    );
  }

  if (!accessReady) {
    return (
      <main className="app-shell auth-shell">
        <div className="auth-card">
          <div className="loading-card" role="status">
            <span className="loading-spinner" aria-hidden="true" />
            <p>Shop ka mehfooz ledger load ho raha hai...</p>
          </div>
          {error && (
            <div className="message-banner error-banner" role="alert">
              <span className="message-icon" aria-hidden="true">!</span>
              <p>{error}</p>
            </div>
          )}
        </div>
      </main>
    );
  }

  if (claimRequired) {
    return (
      <main className="app-shell auth-shell">
        <section className="auth-card">
          <div className="brand-lockup">
            <div className="brand-mark" aria-hidden="true">A</div>
            <div>
              <h1>Aitbaar</h1>
              <p>Purana shared ledger migrate karein</p>
            </div>
          </div>
          <div className="auth-intro">
            <p className="eyebrow">SHOP SETUP</p>
            <h2>Apni shop shuru karein</h2>
            <p>
              Nayi shop banane ke liye code ki zaroorat nahi. 64-character code sirf
              tab chahiye jab aap purane shared ledger ke records import karna chahte hain.
            </p>
          </div>
          {error && (
            <div className="message-banner error-banner" role="alert">
              <span className="message-icon" aria-hidden="true">!</span>
              <p>{error}</p>
            </div>
          )}
          <div className="auth-form">
            <button
              type="button"
              className="primary-button"
              onClick={() => void startNewShop()}
              disabled={authBusy}
            >
              {authBusy ? "Shop setup ho rahi hai..." : "Nayi shop shuru karein"}
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={() => {
                setClaimFormOpen((open) => !open);
                setError("");
              }}
              disabled={authBusy}
            >
              {claimFormOpen ? "Import band karein" : "Purana shared ledger import karein"}
            </button>
            {claimFormOpen && (
              <form className="auth-form" onSubmit={claimLegacyLedger}>
                <label className="field-group">
                  <span className="field-label">Old ledger claim code</span>
                  <input
                    className="text-input"
                    autoComplete="off"
                    value={claimCode}
                    onChange={(event) => setClaimCode(event.target.value)}
                    placeholder="Sirf purane ledger ka code"
                    required
                  />
                </label>
                <button type="submit" className="primary-button" disabled={authBusy}>
                  {authBusy ? "Ledger migrate ho raha hai..." : "Purana khata import karein"}
                </button>
              </form>
            )}
          </div>
          <button type="button" className="text-button auth-back-button" onClick={() => void signOut()}>
            Logout
          </button>
          <p className="auth-footnote">
            Nayi shop banane ke liye Supabase dashboard ya claim code ki zaroorat nahi.
            Purane records import karne hain to code sirf original ledger ke owner se lein.
          </p>
        </section>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <header className="app-header">
        <div className="brand-lockup">
          <div className="brand-mark" aria-hidden="true">A</div>
          <div>
            <h1>Aitbaar</h1>
            <p>{paymentSettings?.shop_name || "Aapka digital udhaar khata"}</p>
          </div>
        </div>
        <div className="header-account-actions">
          <button
            type="button"
            className="secondary-button header-action"
            onClick={() => {
              setSettingsOpen(true);
              setError("");
            }}
          >
            Payment settings
          </button>
          <button
            type="button"
            className="shop-chip logout-chip"
            onClick={() => void signOut()}
            disabled={authBusy}
            title={authUser.email}
          >
            <span aria-hidden="true">●</span> Logout
          </button>
        </div>
      </header>

      {error && !editingCustomer && !payingCustomer && !historyCustomer && (
        <div className="message-banner error-banner" role="alert">
          <span className="message-icon" aria-hidden="true">!</span>
          <p>{error}</p>
          {supabase && authUser && /Ledger load|Trust score load/.test(error) && (
            <button
              className="message-action"
              onClick={() => void loadBalances(supabase, authUser.id)}
              disabled={ledgerLoading}
            >
              {ledgerLoading ? "Rukhein..." : "Dobara load karein"}
            </button>
          )}
        </div>
      )}
      {notice && (
        <div className="message-banner success-banner" role="status">
          <span className="message-icon" aria-hidden="true">✓</span>
          <p>{notice}</p>
          <button
            className="dismiss-button"
            aria-label="Message band karein"
            onClick={() => setNotice("")}
          >
            ×
          </button>
        </div>
      )}

      <section className="balance-card" aria-label="Khate ka khulasa">
        <div className="balance-card-top">
          <div>
            <p className="eyebrow">CUSTOMERS SE LENA HAI</p>
            <h2>Total baaqi</h2>
          </div>
          <span className="balance-card-icon" aria-hidden="true">Rs</span>
        </div>
        <p className="balance-total" aria-live="polite">
          {ledgerLoading ? "Load ho raha hai..." : formatRs(total)}
        </p>
        <div className="balance-card-bottom">
          <span>{balances.length} customers</span>
          <span className="balance-divider" aria-hidden="true" />
          <span>{dueCount} ke paise baaqi</span>
        </div>
      </section>

      {pendingProofs.length > 0 && (
        <section className="proof-inbox" aria-labelledby="proof-inbox-heading">
          <div className="section-heading">
            <span className="step-number step-number-blue">!</span>
            <div>
              <h2 id="proof-inbox-heading">Payment slips review karein</h2>
              <p>Approve karne par hi payment customer ke ledger mein add hogi.</p>
            </div>
            <span className="customer-count">{pendingProofs.length}</span>
          </div>
          <div className="proof-list">
            {pendingProofs.map((proof) => {
              const customer = balances.find((balance) => balance.id === proof.customer_id);
              return (
                <article className="proof-card" key={proof.id}>
                  <div className="proof-card-info">
                    <strong>{customer?.name ?? "Customer"}</strong>
                    <span>{formatRs(Number(proof.amount))} · {proof.payment_method === "bank" ? "Bank" : "Easypaisa"}</span>
                    <small>
                      {proof.source === "customer_link" ? "Customer link se" : "Shopkeeper upload"}
                      {" · "}{new Date(proof.submitted_at).toLocaleString("en-PK")}
                    </small>
                    {proof.payment_reference && <small>Reference: {proof.payment_reference}</small>}
                  </div>
                  <div className="proof-card-actions">
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => void openProofPreview(proof)}
                    >
                      Slip dekhein
                    </button>
                    <button
                      type="button"
                      className="primary-button"
                      onClick={() => void reviewPaymentProof(proof, "approved")}
                      disabled={reviewingProof !== null}
                    >
                      {reviewingProof === proof.id ? "..." : "Approve"}
                    </button>
                    <button
                      type="button"
                      className="secondary-button reject-proof-button"
                      onClick={() => void reviewPaymentProof(proof, "rejected")}
                      disabled={reviewingProof !== null}
                    >
                      Reject
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      <section className="voice-panel" aria-labelledby="voice-heading">
        <div className="section-heading">
          <span className="step-number">1</span>
          <div>
            <h2 id="voice-heading">Bol kar entry karein</h2>
            <p>Urdu, Roman Urdu ya Punjabi mein bol sakte hain.</p>
          </div>
        </div>
        <button
          className={`record-button${recording ? " is-recording" : ""}`}
          onClick={recording ? stopRecording : () => void startRecording()}
          disabled={
            processingAudio ||
            savingIndex !== null ||
            (!recording && entries.length > 0)
          }
          aria-pressed={recording}
        >
          <span className="record-button-icon" aria-hidden="true">
            {processingAudio ? "…" : recording ? "■" : "🎙"}
          </span>
          <span>
            <strong>
              {processingAudio
                ? "Awaaz samajh raha hai..."
                : recording
                  ? "Recording band karein"
                  : entries.length > 0
                    ? "Pehle entry save karein"
                    : "Record shuru karein"}
            </strong>
            <small>
              {processingAudio
                ? "Bas ek lamha"
                : recording
                  ? `${secondsLeft} seconds baqi · dobara tap karke rok dein`
                  : "Mic button dabayein aur bolna shuru karein"}
            </small>
          </span>
        </button>
        {recording && (
          <div className="recording-progress" aria-label={`${secondsLeft} seconds baqi`}>
            <span style={{ width: `${(secondsLeft / MAX_SECONDS) * 100}%` }} />
          </div>
        )}
        <p className="voice-example">
          <strong>Misal:</strong> “Ali ko 500 rupay udhaar likh do”
        </p>
      </section>

      {(entries.length > 0 || transcript || hasProcessedAudio) && (
        <section className="review-section" aria-labelledby="review-heading">
          <div className="section-heading">
            <span className="step-number step-number-blue">2</span>
            <div>
              <h2 id="review-heading">
                {entries.length > 0 ? "Entry check karke save karein" : "Recording ka natija"}
              </h2>
              <p>
                {entries.length > 0
                  ? "Save se pehle naam, raqam aur entry ki qisam check kar lein."
                  : "Aapki awaaz ka khulasa neeche hai."}
              </p>
            </div>
          </div>

          {transcript && (
            <div className="transcript-card">
              <span className="transcript-label">Aap ne kaha</span>
              <p>{transcript}</p>
            </div>
          )}

          {entries.length === 0 && hasProcessedAudio && (
            <div className="empty-result">
              <span aria-hidden="true">🔎</span>
              <div>
                <strong>Koi khata entry nahi mili</strong>
                <p>Customer ka naam aur udhaar ya payment saaf bol kar dobara try karein.</p>
              </div>
            </div>
          )}

          <div className="entry-list">
            {entries.map((entry, index) => {
              const suggestion = closestName(entry.customer, customerNames);
              const warning = limitWarning(entry);
              const existingBalance = balances.find(
                (balance) =>
                  balance.name.toLowerCase() === entry.customer.trim().toLowerCase()
              )?.balance;
              const projectedBalance =
                existingBalance === undefined
                  ? null
                  : Number(existingBalance) +
                    (entry.type === "udhaar" ? entry.amount : -entry.amount);

              return (
                <article className="entry-card" key={`${entry.customer}-${entry.type}-${index}`}>
                  <div className="entry-card-header">
                    <span className="entry-status">
                      {entry.confidence < 0.6 ? "Zara check karein" : "Save se pehle check karein"}
                    </span>
                    <span className="entry-number">Entry {index + 1}</span>
                  </div>
                  <label className="field-label" htmlFor={`customer-${index}`}>
                    Customer ka naam
                  </label>
                  <input
                    id={`customer-${index}`}
                    value={entry.customer}
                    onChange={(event) => updateEntry(index, { customer: event.target.value })}
                    className="text-input"
                    placeholder="Misal: Ali Khan"
                    autoComplete="off"
                  />
                  {suggestion && (
                    <button
                      type="button"
                      className="suggestion-button"
                      onClick={() => updateEntry(index, { customer: suggestion })}
                    >
                      Kya aap “{suggestion}” keh rahe hain? Istemaal karein
                    </button>
                  )}

                  <div className="entry-fields">
                    <div className="field-group">
                      <label className="field-label" htmlFor={`amount-${index}`}>Raqam (Rs.)</label>
                      <input
                        id={`amount-${index}`}
                        type="number"
                        inputMode="decimal"
                        min="1"
                        step="1"
                        value={entry.amount}
                        onChange={(event) =>
                          updateEntry(index, { amount: Number(event.target.value) })
                        }
                        className="text-input"
                      />
                    </div>
                    <div className="field-group">
                      <label className="field-label" htmlFor={`type-${index}`}>Entry ki qisam</label>
                      <select
                        id={`type-${index}`}
                        value={entry.type}
                        onChange={(event) =>
                          updateEntry(index, {
                            type: event.target.value as Entry["type"],
                          })
                        }
                        className="text-input"
                      >
                        <option value="udhaar">Udhaar — paise lene hain</option>
                        <option value="payment">Payment — paise mil gaye</option>
                      </select>
                    </div>
                  </div>

                  {entry.items && <p className="entry-items">Samaan: {entry.items}</p>}
                  {entry.type === "udhaar" && (
                    <label className="field-group due-date-field">
                      <span className="field-label">Udhaar ki aakhri tareekh (rating ke liye)</span>
                      <input
                        type="date"
                        value={entry.due_at ?? ""}
                        onChange={(event) =>
                          updateEntry(index, { due_at: event.target.value || null })
                        }
                        className="text-input"
                      />
                      <span className="form-hint">
                        Is tareekh tak jama hui qistain on-time score mein gini jayengi.
                        Tareekh khali ho to yeh udhaar rating mein shamil nahi hoga;
                        qistain pehle sab se purani due tareekh wale udhaar par lagen gi.
                      </span>
                    </label>
                  )}
                  {projectedBalance !== null && (
                    <p className="balance-preview">
                      Save ke baad andazati baaqaya: <strong>{formatRs(projectedBalance)}</strong>
                    </p>
                  )}
                  {warning && <p className="warning-message" role="status">{warning}</p>}

                  <div className="entry-actions">
                    <button
                      type="button"
                      className="primary-button"
                      onClick={() => void saveEntry(index)}
                      disabled={!supabase || savingIndex !== null}
                    >
                      {savingIndex === index ? "Save ho raha hai..." : "✓  Entry save karein"}
                    </button>
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => {
                        setEntries((current) =>
                          current.filter((_, entryIndex) => entryIndex !== index)
                        );
                        setError("");
                        if (entries.length === 1) {
                          setTranscript("");
                          setHasProcessedAudio(false);
                        }
                      }}
                      disabled={savingIndex !== null}
                    >
                      Cancel
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      <section className="customers-section" aria-labelledby="customers-heading">
        <div className="customers-heading-row">
          <div className="section-heading">
            <span className="step-number step-number-gold">3</span>
            <div>
              <h2 id="customers-heading">Customers ka khata</h2>
              <p>Har customer ka baaqaya aur limit.</p>
            </div>
          </div>
          <span className="customer-count">{balances.length}</span>
        </div>

        <label className="search-box">
          <span aria-hidden="true">⌕</span>
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Naam ya phone se dhoondein"
            aria-label="Customer naam ya phone se dhoondein"
          />
          {search && (
            <button
              type="button"
              aria-label="Search saaf karein"
              onClick={() => setSearch("")}
            >
              ×
            </button>
          )}
        </label>

        <div className="filter-row" role="group" aria-label="Customer filter">
          {([
            ["all", "Sab"],
            ["due", "Baqaaya baqi"],
            ["settled", "Ada ho gaya"],
          ] as const).map(([value, label]) => (
            <button
              type="button"
              key={value}
              className={`filter-chip${filter === value ? " is-selected" : ""}`}
              onClick={() => setFilter(value)}
              aria-pressed={filter === value}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            className="refresh-button"
            onClick={() => supabase && authUser && void loadBalances(supabase, authUser.id)}
            disabled={!supabase || ledgerLoading}
          >
            {ledgerLoading ? "Load..." : "↻ Refresh"}
          </button>
        </div>

        {ledgerLoading && balances.length === 0 ? (
          <div className="loading-card" role="status">
            <span className="loading-spinner" aria-hidden="true" />
            <p>Khata load ho raha hai...</p>
          </div>
        ) : visibleBalances.length === 0 ? (
          <div className="empty-ledger">
            <span className="empty-ledger-icon" aria-hidden="true">📒</span>
            <h3>{balances.length === 0 ? "Abhi koi customer nahi" : "Koi customer nahi mila"}</h3>
            <p>
              {balances.length === 0
                ? "Pehli voice entry save karein—customer khud khate mein aa jayega."
                : "Search ya filter badal kar dobara dekhein."}
            </p>
            {search && (
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  setSearch("");
                  setFilter("all");
                }}
              >
                Search aur filter saaf karein
              </button>
            )}
          </div>
        ) : (
          <div className="customer-list">
            {visibleBalances.map((balance) => {
              const phone = balance.phone ? normalizePhone(balance.phone) : null;
              const customerTrust = phone ? trust[phone] : null;

              return (
                <article className="customer-card" key={balance.id}>
                  <div className="customer-card-main">
                    <div className="customer-avatar" aria-hidden="true">
                      {balance.name.trim().charAt(0).toUpperCase()}
                    </div>
                    <div className="customer-info">
                      <h3>{balance.name}</h3>
                      <p className="customer-balance">
                        {formatRs(Number(balance.balance))} baaqi
                      </p>
                      <p className="customer-limit">
                        Limit: {formatRs(Number(balance.credit_limit))}
                      </p>
                      {balance.phone && (
                        <p className="customer-phone">
                          +{balance.phone.replace(/^\+/, "")}
                        </p>
                      )}
                      {customerTrust && (
                        <span
                          className="trust-badge"
                          title={
                            customerTrust.isOnTimeScore
                              ? "Phone aur due date wali repayments par mabni on-time score"
                              : "Maujooda shared trust score; on-time rating ke liye due dates chahiye"
                          }
                        >
                          {customerTrust.isOnTimeScore ? "Time par" : "Bharosa"}{" "}
                          {customerTrust.score}%
                          {" · "}{customerTrust.profileCount} profiles
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      className="edit-customer-button"
                      onClick={() => openCustomerEditor(balance)}
                      aria-label={`${balance.name} ki phone aur credit limit badlein`}
                    >
                      Edit
                    </button>
                  </div>
                  {Number(balance.balance) > 0 && (
                    <div className="customer-actions">
                      <button
                        type="button"
                        className="customer-action-button installment-button"
                        onClick={() => openPaymentForm(balance)}
                      >
                        <span aria-hidden="true">＋</span> Qist jama karein
                      </button>
                      <a
                        className="customer-action-button whatsapp-button"
                        href={reminderLink(balance)}
                        target="_blank"
                        rel="noreferrer"
                        onClick={() => void logReminder(balance)}
                      >
                        <span aria-hidden="true">↗</span>
                        Reminder
                      </a>
                      <button
                        type="button"
                        className="customer-action-button payment-link-button"
                        onClick={() => void createPaymentLink(balance)}
                        disabled={linkingCustomer === balance.id}
                      >
                        <span aria-hidden="true">⌁</span>
                        {linkingCustomer === balance.id ? "Link ban raha hai..." : "Payment link"}
                      </button>
                      <button
                        type="button"
                        className="customer-action-button proof-upload-button"
                        onClick={() => {
                          setUploadingForCustomer(balance);
                          setOwnerProofAmount("");
                          setOwnerProofFile(null);
                          setOwnerProofReference("");
                          setOwnerProofMethod("easypaisa");
                          setError("");
                        }}
                      >
                        <span aria-hidden="true">↑</span> Slip upload
                      </button>
                    </div>
                  )}
                  <button
                    type="button"
                    className="history-button"
                    onClick={() => void openCustomerHistory(balance)}
                    disabled={!supabase}
                  >
                    <span aria-hidden="true">◷</span> Puri len-den history dekhein
                  </button>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <footer className="app-footer">
        Aitbaar · Aapka shop ka shared khata
      </footer>

      {editingCustomer && (
        <div
          className="modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !savingCustomer) {
              setEditingCustomer(null);
              setError("");
            }
          }}
        >
          <section
            className="customer-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-customer-heading"
          >
            <div className="modal-heading">
              <div>
                <p className="eyebrow">CUSTOMER DETAILS</p>
                <h2 id="edit-customer-heading">{editingCustomer.name}</h2>
              </div>
              <button
                type="button"
                className="dismiss-button modal-close"
                aria-label="Band karein"
                onClick={() => {
                  if (!savingCustomer) {
                    setEditingCustomer(null);
                    setError("");
                  }
                }}
                disabled={savingCustomer}
              >
                ×
              </button>
            </div>
            {error && (
              <div className="message-banner error-banner" role="alert">
                <span className="message-icon" aria-hidden="true">!</span>
                <p>{error}</p>
              </div>
            )}
            <form onSubmit={saveCustomerDetails}>
              <label className="field-group">
                <span className="field-label">WhatsApp number</span>
                <input
                  className="text-input"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  placeholder="03001234567"
                  value={phoneInput}
                  onChange={(event) => setPhoneInput(event.target.value)}
                />
              </label>
              <label className="field-group">
                <span className="field-label">Udhaar ki limit (Rs.)</span>
                <input
                  className="text-input"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step="1"
                  value={limitInput}
                  onChange={(event) => setLimitInput(event.target.value)}
                />
              </label>
              <p className="form-hint">
                Number optional hai. Khali chhorne se purana number hat jayega.
              </p>
              <div className="entry-actions">
                <button type="submit" className="primary-button" disabled={savingCustomer}>
                  {savingCustomer ? "Save ho raha hai..." : "Changes save karein"}
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => {
                    if (!savingCustomer) {
                      setEditingCustomer(null);
                      setError("");
                    }
                  }}
                  disabled={savingCustomer}
                >
                  Cancel
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {payingCustomer && (
        <div
          className="modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !savingPayment) {
              setPayingCustomer(null);
              setError("");
            }
          }}
        >
          <section
            className="customer-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="installment-heading"
          >
            <div className="modal-heading">
              <div>
                <p className="eyebrow">PARTIAL PAYMENT</p>
                <h2 id="installment-heading">{payingCustomer.name} ki qist</h2>
              </div>
              <button
                type="button"
                className="dismiss-button modal-close"
                aria-label="Band karein"
                onClick={() => {
                  if (!savingPayment) {
                    setPayingCustomer(null);
                    setError("");
                  }
                }}
                disabled={savingPayment}
              >
                ×
              </button>
            </div>
            <p className="balance-preview">
              Baaqi raqam: <strong>{formatRs(payingCustomer.balance)}</strong>
            </p>
            {error && (
              <div className="message-banner error-banner" role="alert">
                <span className="message-icon" aria-hidden="true">!</span>
                <p>{error}</p>
              </div>
            )}
            <form onSubmit={saveInstallmentPayment}>
              <label className="field-group">
                <span className="field-label">Is qist mein kitne paise mile? (Rs.)</span>
                <input
                  className="text-input"
                  type="number"
                  inputMode="decimal"
                  min="1"
                  max={payingCustomer.balance}
                  step="1"
                  value={paymentAmount}
                  onChange={(event) => setPaymentAmount(event.target.value)}
                  required
                />
              </label>
              <label className="field-group">
                <span className="field-label">Payment ka tareeqa</span>
                <select
                  className="text-input"
                  value={paymentMethod}
                  onChange={(event) =>
                    setPaymentMethod(event.target.value as PaymentMethod)
                  }
                >
                  <option value="cash">Cash</option>
                  <option value="bank">Bank transfer</option>
                  <option value="easypaisa">Easypaisa</option>
                </select>
              </label>
              {paymentMethod !== "cash" && (
                <label className="field-group">
                  <span className="field-label">Reference / transaction ID (optional)</span>
                  <input
                    className="text-input"
                    value={paymentReference}
                    onChange={(event) => setPaymentReference(event.target.value)}
                    placeholder="Misal: transfer reference"
                    maxLength={100}
                  />
                </label>
              )}
              <p className="form-hint">
                Har jama-shuda qist alag record hogi. Yeh entry payment record karti hai,
                paisay transfer nahi karti.
              </p>
              <div className="entry-actions">
                <button type="submit" className="primary-button" disabled={savingPayment}>
                  {savingPayment ? "Qist save ho rahi hai..." : "Qist record karein"}
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => {
                    if (!savingPayment) {
                      setPayingCustomer(null);
                      setError("");
                    }
                  }}
                  disabled={savingPayment}
                >
                  Cancel
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {historyCustomer && (
        <div
          className="modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !historyLoading) {
              setHistoryCustomer(null);
              setError("");
            }
          }}
        >
          <section
            className="customer-modal history-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="history-heading"
          >
            <div className="modal-heading">
              <div>
                <p className="eyebrow">LEDGER HISTORY · KEPT FOR AT LEAST 6 MONTHS AFTER SETTLEMENT</p>
                <h2 id="history-heading">{historyCustomer.name}</h2>
              </div>
              <button
                type="button"
                className="dismiss-button modal-close"
                aria-label="Band karein"
                onClick={() => {
                  setHistoryCustomer(null);
                  setError("");
                }}
              >
                ×
              </button>
            </div>
            {error && (
              <div className="message-banner error-banner" role="alert">
                <span className="message-icon" aria-hidden="true">!</span>
                <p>{error}</p>
              </div>
            )}
            {historyLoading ? (
              <div className="loading-card" role="status">
                <span className="loading-spinner" aria-hidden="true" />
                <p>History load ho rahi hai...</p>
              </div>
            ) : customerHistory.length === 0 && !error ? (
              <div className="empty-ledger">
                <span className="empty-ledger-icon" aria-hidden="true">📒</span>
                <h3>Abhi koi transaction nahi</h3>
                <p>Is customer ke naye udhaar aur qist yahan nazar aayenge.</p>
              </div>
            ) : (
              <div className="history-list">
                {customerHistory.map((transaction) => (
                  <article className="history-item" key={transaction.id}>
                    <div className="history-item-main">
                      <span className={`history-type${transaction.type === "payment" ? " is-payment" : ""}`}>
                        {transaction.type === "payment" ? "Qist / payment" : "Naya udhaar"}
                      </span>
                      <strong>{formatRs(Number(transaction.amount))}</strong>
                    </div>
                    <p className="history-meta">
                      {new Date(transaction.created_at).toLocaleString("en-PK", {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                      {transaction.type === "payment" &&
                        ` · ${transaction.payment_method === "easypaisa" ? "Easypaisa" : transaction.payment_method === "bank" ? "Bank" : "Cash"}`}
                    </p>
                    {transaction.items && (
                      <p className="history-details">Samaan: {transaction.items}</p>
                    )}
                    {transaction.due_at && (
                      <p className="history-details">
                        Aakhri tareekh: {new Date(
                          `${transaction.due_at}T00:00:00`
                        ).toLocaleDateString("en-PK")}
                      </p>
                    )}
                    {transaction.payment_reference && (
                      <p className="history-details">
                        Reference: {transaction.payment_reference}
                      </p>
                    )}
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {settingsOpen && (
        <div
          className="modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !savingSettings) {
              setSettingsOpen(false);
              setError("");
            }
          }}
        >
          <section className="customer-modal" role="dialog" aria-modal="true" aria-labelledby="settings-heading">
            <div className="modal-heading">
              <div>
                <p className="eyebrow">CUSTOMER PAYMENT DETAILS</p>
                <h2 id="settings-heading">Shop payment settings</h2>
              </div>
              <button
                type="button"
                className="dismiss-button modal-close"
                aria-label="Band karein"
                onClick={() => !savingSettings && setSettingsOpen(false)}
                disabled={savingSettings}
              >
                ×
              </button>
            </div>
            {error && (
              <div className="message-banner error-banner" role="alert">
                <span className="message-icon" aria-hidden="true">!</span>
                <p>{error}</p>
              </div>
            )}
            <form onSubmit={savePaymentSettings} className="settings-form">
              <label className="field-group">
                <span className="field-label">Shop ka naam</span>
                <input
                  className="text-input"
                  value={settingsDraft.shop_name}
                  onChange={(event) => setSettingsDraft((current) => ({ ...current, shop_name: event.target.value }))}
                  maxLength={100}
                  required
                />
              </label>
              <div className="settings-account-block">
                <h3>Bank account <span>Optional</span></h3>
                <label className="field-group">
                  <span className="field-label">Bank ka naam</span>
                  <input
                    className="text-input"
                    value={settingsDraft.bank_name}
                    onChange={(event) => setSettingsDraft((current) => ({ ...current, bank_name: event.target.value }))}
                    maxLength={100}
                    placeholder="Misal: HBL"
                  />
                </label>
                <label className="field-group">
                  <span className="field-label">Account title</span>
                  <input
                    className="text-input"
                    value={settingsDraft.bank_account_title}
                    onChange={(event) => setSettingsDraft((current) => ({ ...current, bank_account_title: event.target.value }))}
                    maxLength={100}
                  />
                </label>
                <label className="field-group">
                  <span className="field-label">Account / IBAN number</span>
                  <input
                    className="text-input"
                    value={settingsDraft.bank_account_number}
                    onChange={(event) => setSettingsDraft((current) => ({ ...current, bank_account_number: event.target.value }))}
                    maxLength={100}
                  />
                </label>
              </div>
              <div className="settings-account-block">
                <h3>Easypaisa <span>Optional</span></h3>
                <label className="field-group">
                  <span className="field-label">Account title</span>
                  <input
                    className="text-input"
                    value={settingsDraft.easypaisa_account_title}
                    onChange={(event) => setSettingsDraft((current) => ({ ...current, easypaisa_account_title: event.target.value }))}
                    maxLength={100}
                  />
                </label>
                <label className="field-group">
                  <span className="field-label">Easypaisa number</span>
                  <input
                    className="text-input"
                    type="tel"
                    value={settingsDraft.easypaisa_number}
                    onChange={(event) => setSettingsDraft((current) => ({ ...current, easypaisa_number: event.target.value }))}
                    maxLength={30}
                  />
                </label>
              </div>
              <p className="form-hint">
                Yeh account details sirf aapke private payment link par dikhengi. Kam az kam ek payment method set karein.
              </p>
              <div className="entry-actions">
                <button type="submit" className="primary-button" disabled={savingSettings}>
                  {savingSettings ? "Save ho raha hai..." : "Settings save karein"}
                </button>
                <button type="button" className="secondary-button" onClick={() => !savingSettings && setSettingsOpen(false)}>
                  Cancel
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {uploadingForCustomer && (
        <div className="modal-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget && !savingOwnerProof) {
            setUploadingForCustomer(null);
            setError("");
          }
        }}>
          <section className="customer-modal" role="dialog" aria-modal="true" aria-labelledby="owner-proof-heading">
            <div className="modal-heading">
              <div>
                <p className="eyebrow">SHOPKEEPER UPLOAD</p>
                <h2 id="owner-proof-heading">{uploadingForCustomer.name} ki payment slip</h2>
              </div>
              <button
                type="button"
                className="dismiss-button modal-close"
                aria-label="Band karein"
                onClick={() => !savingOwnerProof && setUploadingForCustomer(null)}
                disabled={savingOwnerProof}
              >
                ×
              </button>
            </div>
            <p className="balance-preview">Baaqi: <strong>{formatRs(uploadingForCustomer.balance)}</strong></p>
            {error && (
              <div className="message-banner error-banner" role="alert">
                <span className="message-icon" aria-hidden="true">!</span>
                <p>{error}</p>
              </div>
            )}
            <form className="settings-form" onSubmit={saveShopkeeperProof}>
              <label className="field-group">
                <span className="field-label">Payment amount (Rs.)</span>
                <input className="text-input" type="number" min="1" max={uploadingForCustomer.balance} step="0.01" value={ownerProofAmount} onChange={(event) => setOwnerProofAmount(event.target.value)} required />
              </label>
              <label className="field-group">
                <span className="field-label">Payment method</span>
                <select className="text-input" value={ownerProofMethod} onChange={(event) => setOwnerProofMethod(event.target.value as "bank" | "easypaisa")}>
                  <option value="easypaisa">Easypaisa</option>
                  <option value="bank">Bank transfer</option>
                </select>
              </label>
              <label className="field-group">
                <span className="field-label">Transaction reference (optional)</span>
                <input className="text-input" value={ownerProofReference} onChange={(event) => setOwnerProofReference(event.target.value)} maxLength={100} />
              </label>
              <label className="field-group">
                <span className="field-label">Slip file (JPG, PNG, PDF · max 5 MB)</span>
                <input className="text-input" type="file" accept="image/jpeg,image/png,application/pdf" onChange={(event) => setOwnerProofFile(event.target.files?.[0] ?? null)} required />
              </label>
              <p className="form-hint">Slip pending rahegi. Review inbox se approve karne par hi payment ledger mein add hogi.</p>
              <div className="entry-actions">
                <button type="submit" className="primary-button" disabled={savingOwnerProof}>
                  {savingOwnerProof ? "Upload ho rahi hai..." : "Slip upload karein"}
                </button>
                <button type="button" className="secondary-button" onClick={() => !savingOwnerProof && setUploadingForCustomer(null)}>Cancel</button>
              </div>
            </form>
          </section>
        </div>
      )}

      {paymentLink && (
        <div className="modal-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setPaymentLink(null);
        }}>
          <section className="customer-modal" role="dialog" aria-modal="true" aria-labelledby="payment-link-heading">
            <div className="modal-heading">
              <div>
                <p className="eyebrow">CUSTOMER PAYMENT PORTAL</p>
                <h2 id="payment-link-heading">{paymentLink.customerName} ke liye link</h2>
              </div>
              <button type="button" className="dismiss-button modal-close" aria-label="Band karein" onClick={() => setPaymentLink(null)}>×</button>
            </div>
            <p className="form-hint">Customer link khol kar account details dekh sakta hai aur payment slip private taur par bhej sakta hai.</p>
            <label className="field-group">
              <span className="field-label">Shareable link · 30 din valid</span>
              <input className="text-input payment-link-field" readOnly value={paymentLink.url} onFocus={(event) => event.target.select()} />
            </label>
            <div className="entry-actions">
              <button type="button" className="primary-button" onClick={() => void copyPaymentLink()}>Link copy karein</button>
              <a className="secondary-button" href={paymentLink.url} target="_blank" rel="noreferrer">Portal kholein</a>
            </div>
            <p className="form-hint">Link ko sirf isi customer ke saath share karein; link khud payment ka proof nahi hota.</p>
          </section>
        </div>
      )}

      {proofPreview && (
        <div className="modal-backdrop proof-preview-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setProofPreview(null);
        }}>
          <section className="customer-modal proof-preview-modal" role="dialog" aria-modal="true" aria-labelledby="proof-preview-heading">
            <div className="modal-heading">
              <div>
                <p className="eyebrow">PRIVATE PAYMENT PROOF</p>
                <h2 id="proof-preview-heading">{proofPreview.name}</h2>
              </div>
              <button type="button" className="dismiss-button modal-close" aria-label="Band karein" onClick={() => setProofPreview(null)}>×</button>
            </div>
            {proofPreview.contentType === "application/pdf" ? (
              <iframe className="proof-pdf-frame" title="Payment slip" src={proofPreview.url} />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img className="proof-image-preview" src={proofPreview.url} alt={`${proofPreview.name} ki payment slip`} />
            )}
          </section>
        </div>
      )}
    </main>
  );
}
