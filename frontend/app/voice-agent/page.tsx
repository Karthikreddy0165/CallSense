"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  PhoneCall,
  Send,
  Upload,
  Volume2,
  RotateCcw,
  ShieldCheck,
  AlertTriangle,
  UserCheck,
  Ban,
  RefreshCw,
  History,
} from "lucide-react";
import AudioRecorderButton from "@/components/AudioRecorderButton";
import {
  ApiClientError,
  generateSpeech,
  listConversations,
  listLedgerLoans,
  resolveAudioUrl,
  sendAgentMessage,
  transcribeAudio,
} from "@/lib/api";
import type {
  AgentMessageItem,
  AgentResponse,
  ConversationRecord,
  LedgerLoanItem,
} from "@/types/callsense";

const ACTIVE_CONV_KEY = "callsense_active_conversation_id";

const LANGUAGES = [
  { code: "en-IN", label: "English (en-IN)" },
  { code: "hi-IN", label: "Hindi (hi-IN)" },
  { code: "kn-IN", label: "Kannada (kn-IN)" },
  { code: "te-IN", label: "Telugu (te-IN)" },
];

function buildQuickScenarios(lang: string, borrowerName: string) {
  const firstName = borrowerName.split(" ")[0] || borrowerName;
  const map: Record<string, { label: string; text: string }[]> = {
    "en-IN": [
      { label: "Verify Identity", text: `Yes, this is ${borrowerName} speaking.` },
      { label: "Agree to Pay", text: "Okay, I agree to pay the remaining balance soon." },
      { label: "Request Extension", text: "Can I get a two-week extension on the repayment date?" },
      { label: "Already Paid", text: "I already completed this payment last week." },
      { label: "Financial Hardship", text: "I lost my job recently and am facing severe financial hardship." },
      { label: "Dispute Balance", text: "This balance is wrong, I dispute the outstanding amount." },
      { label: "Human Agent", text: "Please connect me to a human representative." },
      { label: "Stop Calls", text: "Please stop calling me and do not contact me again." },
    ],
    "hi-IN": [
      { label: "पहचान पुष्टि", text: `हाँ, मैं ${firstName} बोल रहा हूँ।` },
      { label: "भुगतान सहमति", text: "ठीक है, मैं जल्द ही बकाया राशि का भुगतान कर दूंगा।" },
      { label: "मोहलत अनुरोध", text: "क्या मुझे भुगतान के लिए अगले महीने तक समय मिल सकता है?" },
      { label: "भुगतान हो चुका", text: "मैंने पिछले हफ्ते ही भुगतान कर दिया है।" },
      { label: "आर्थिक तंगी", text: "मेरी नौकरी चली गई है और अभी बहुत आर्थिक कठिनाई है।" },
      { label: "राशि विवाद", text: "यह बकाया राशि गलत है, मैं इस पर विवाद दर्ज करना चाहता हूँ।" },
      { label: "मानव प्रतिनिधि", text: "कृपया मेरी बात किसी मानव प्रतिनिधि से करवाएं।" },
      { label: "कॉल बंद करें", text: "कृपया मुझे दोबारा कॉल मत कीजिए।" },
    ],
    "kn-IN": [
      { label: "ಗುರುತು ದೃಢೀಕರಣ", text: `ಹೌದು, ನಾನು ${firstName} ಮಾತನಾಡುತ್ತಿದ್ದೇನೆ.` },
      { label: "ಪಾವತಿ ಒಪ್ಪಿಗೆ", text: "ಸರಿ, ನಾನು ಬಾಕಿ ಹಣವನ್ನು ಶೀಘ್ರದಲ್ಲೇ ಪಾವತಿಸುತ್ತೇನೆ." },
      { label: "ಸಮಯ ವಿಸ್ತರಣೆ", text: "ಪಾವತಿಗೆ ನನಗೆ ಇನ್ನೂ ಕೆಲವು ದಿನಗಳ ಸಮಯ ಬೇಕು." },
      { label: "ಈಗಾಗಲೇ ಪಾವತಿಸಲಾಗಿದೆ", text: "ನಾನು ಈಗಾಗಲೇ ಕಳೆದ ವಾರ ಪಾವತಿ ಮಾಡಿದ್ದೇನೆ." },
      { label: "ಆರ್ಥಿಕ ತೊಂದರೆ", text: "ನನಗೆ ಕೆಲಸ ಇಲ್ಲದೆ ಆರ್ಥಿಕವಾಗಿ ತುಂಬಾ ಕಷ್ಟವಾಗಿದೆ." },
      { label: "ಬಾಕಿ ವಿವಾದ", text: "ಈ ಬಾಕಿ ಮೊತ್ತ ತಪ್ಪಾಗಿದೆ, ನಾನು ಇದನ್ನು ಒಪ್ಪುವುದಿಲ್ಲ." },
      { label: "ಮಾನವ ಪ್ರತಿನಿಧಿ", text: "ದಯವಿಟ್ಟು ನನ್ನನ್ನು ಮಾನವ ಪ್ರತಿನಿಧಿಗೆ ಸಂಪರ್ಕಿಸಿ." },
      { label: "ಕರೆ ನಿಲ್ಲಿಸಿ", text: "ದಯವಿಟ್ಟು ನನಗೆ ಇನ್ನು ಮುಂದೆ ಕರೆ ಮಾಡಬೇಡಿ." },
    ],
    "te-IN": [
      { label: "గుర్తింపు నిర్ధారణ", text: `అవును, నేను ${firstName} మాట్లాడుతున్నాను.` },
      { label: "చెల్లింపు అంగీకారం", text: "సరే, నేను త్వరలో బకాయి మొత్తం చెల్లిస్తాను." },
      { label: "సమయం పొడిగింపు", text: "చెల్లింపు కోసం నాకు మరికొన్ని రోజులు సమయం కావాలి." },
      { label: "ఇప్పటికే చెల్లించాను", text: "నేను ఇప్పటికే గత వారం చెల్లింపు పూర్తి చేశాను." },
      { label: "ఆర్థిక ఇబ్బంది", text: "నాకు డ్యూటీలు తక్కువగా ఉండి ఆర్థికంగా చాలా ఇబ్బందిగా ఉంది." },
      { label: "బకాయి వివాదం", text: "ఈ బకాయి మొత్తం తప్పుగా ఉంది, నేను దీనిపై అభ్యంతరం తెలుపుతున్నాను." },
      { label: "మానవ ప్రతినిధి", text: "దయచేసి నన్ను మానవ ప్రతినిధికి కనెక్ట్ చేయండి." },
      { label: "కాల్స్ ఆపండి", text: "దయచేసి నాకు ఇకపై ఫోన్ చేయకండి." },
    ],
  };
  return map[lang] || map["en-IN"];
}

export default function VoiceAgentPage() {
  const [loans, setLoans] = useState<LedgerLoanItem[]>([]);
  const [ledgerSource, setLedgerSource] = useState<string>("loading...");
  const [selectedLoanId, setSelectedLoanId] = useState<string>("");
  const [savedCalls, setSavedCalls] = useState<ConversationRecord[]>([]);

  const [language, setLanguage] = useState("en-IN");
  const [autoDetectSpeech, setAutoDetectSpeech] = useState(true);
  const [assumeVerified, setAssumeVerified] = useState(false);
  const [statusLabel, setStatusLabel] = useState<string | null>(null);
  const [conversationId, setConversationId] = useState<string | undefined>(undefined);
  const [session, setSession] = useState<AgentResponse | ConversationRecord | null>(null);
  const [turns, setTurns] = useState<AgentMessageItem[]>([]);
  const [inputText, setInputText] = useState("");
  const [busy, setBusy] = useState(false);
  const [speechNotice, setSpeechNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [detectedSpeechLang, setDetectedSpeechLang] = useState<string | null>(null);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);

  const applySavedConversation = (conv: ConversationRecord) => {
    setConversationId(conv.id);
    localStorage.setItem(ACTIVE_CONV_KEY, conv.id);
    setSession(conv);
    setTurns(conv.messages || []);
    if (conv.language && LANGUAGES.some((l) => l.code === conv.language)) {
      setLanguage(conv.language);
    }
    if (conv.loan_id) {
      setSelectedLoanId(conv.loan_id);
    }
    setError(null);
  };

  const refreshSavedCalls = async () => {
    try {
      const list = await listConversations();
      setSavedCalls(list);
      return list;
    } catch {
      return [];
    }
  };

  const refreshLedger = async (force = false) => {
    try {
      const res = await listLedgerLoans("OPEN", force);
      setLoans(res.loans);
      setLedgerSource(res.source);
      return res.loans;
    } catch {
      return [];
    }
  };

  const trySynthesizeAndAttach = async (
    text: string,
    langCode: string,
    turnIndex: number,
    convId?: string
  ) => {
    try {
      const tts = await generateSpeech({
        text,
        language_code: langCode,
        model: "bulbul:v3",
        conversation_id: convId,
      });
      const fullUrl = resolveAudioUrl(tts.audio_url);
      setTurns((prev) =>
        prev.map((t, i) => (i === turnIndex ? { ...t, audioUrl: tts.audio_url } : t))
      );
      if (audioPlayerRef.current) {
        audioPlayerRef.current.src = fullUrl;
        audioPlayerRef.current.play().catch(() => {
          // autoplay may require click
        });
      }
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 503) {
        setSpeechNotice(
          `Sarvam Bulbul TTS unavailable: ${err.message} Text conversation continues normally.`
        );
      } else {
        setSpeechNotice(
          err instanceof Error
            ? `TTS synthesis notice: ${err.message}`
            : "TTS synthesis unavailable."
        );
      }
    }
  };

  const startNewCall = async (
    targetLang = language,
    loanIdOverride?: string,
    verifiedOverride = assumeVerified
  ) => {
    const targetLoanId = loanIdOverride ?? selectedLoanId;
    setBusy(true);
    setStatusLabel("Starting call...");
    setError(null);
    setSpeechNotice(null);
    setDetectedSpeechLang(null);
    try {
      const res = await sendAgentMessage({
        message: "",
        language: targetLang,
        action: "start",
        assume_verified: verifiedOverride,
        loan_id: targetLoanId || undefined,
      });
      setConversationId(res.id);
      localStorage.setItem(ACTIVE_CONV_KEY, res.id);
      setSession(res);
      setTurns(res.messages);
      if (res.loan_id) setSelectedLoanId(res.loan_id);
      if (res.service_notice) {
        setSpeechNotice(res.service_notice);
      }
      setStatusLabel("Generating voice reply...");
      await trySynthesizeAndAttach(res.reply, targetLang, 0, res.id);
      await refreshSavedCalls();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start conversation.");
    } finally {
      setBusy(false);
      setStatusLabel(null);
    }
  };

  useEffect(() => {
    let active = true;
    (async () => {
      const [loanList, convList] = await Promise.all([
        listLedgerLoans("OPEN", false).catch(() => null),
        listConversations().catch(() => []),
      ]);
      if (!active) return;

      const loadedLoans = loanList?.loans || [];
      if (loanList) {
        setLoans(loadedLoans);
        setLedgerSource(loanList.source);
      }
      setSavedCalls(convList);

      const savedActiveId =
        typeof window !== "undefined" ? localStorage.getItem(ACTIVE_CONV_KEY) : null;
      const matched =
        convList.find((c) => c.id === savedActiveId) || convList[0] || null;

      if (matched) {
        applySavedConversation(matched);
        if (!matched.loan_id && loadedLoans[0]?.id) {
          setSelectedLoanId(loadedLoans[0].id);
        }
      } else {
        const firstLoanId = loadedLoans[0]?.id || "";
        if (firstLoanId) setSelectedLoanId(firstLoanId);
        // Create initial call only if no saved conversations exist
        try {
          const res = await sendAgentMessage({
            message: "",
            language: "en-IN",
            action: "start",
            loan_id: firstLoanId || undefined,
          });
          if (!active) return;
          setConversationId(res.id);
          localStorage.setItem(ACTIVE_CONV_KEY, res.id);
          setSession(res);
          setTurns(res.messages);
          await trySynthesizeAndAttach(res.reply, "en-IN", 0, res.id);
          const updated = await listConversations().catch(() => []);
          if (active) setSavedCalls(updated);
        } catch (err) {
          if (active) {
            setError(err instanceof Error ? err.message : "Failed to initialize call.");
          }
        }
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  const handleSendText = async (
    textToSend: string,
    overrideLang?: string,
    userAudioUrl?: string
  ) => {
    const clean = textToSend.trim();
    if (!clean) return;
    const activeLang = overrideLang || language;
    setBusy(true);
    setStatusLabel("Thinking with Groq AI...");
    setError(null);
    setInputText("");

    try {
      const res = await sendAgentMessage({
        conversation_id: conversationId,
        message: clean,
        language: activeLang,
        action: "message",
        assume_verified: assumeVerified,
        loan_id: selectedLoanId || undefined,
        user_audio_url: userAudioUrl,
      });
      setConversationId(res.id);
      localStorage.setItem(ACTIVE_CONV_KEY, res.id);
      setSession(res);
      if (res.service_notice) {
        setSpeechNotice(res.service_notice);
      }

      setTurns(res.messages);
      const lastIndex = res.messages.length - 1;
      setStatusLabel("Synthesizing voice output...");
      await trySynthesizeAndAttach(res.reply, activeLang, lastIndex, res.id);
      await refreshSavedCalls();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to process message.");
    } finally {
      setBusy(false);
      setStatusLabel(null);
    }
  };

  const handleVoiceAudio = async (file: File) => {
    setBusy(true);
    setStatusLabel("Transcribing speech with Sarvam Saaras...");
    setError(null);
    setSpeechNotice(null);
    try {
      const stt = await transcribeAudio({
        file,
        language_code: autoDetectSpeech ? "unknown" : language,
        mode: "transcribe",
        model: "saaras:v4",
      });

      let replyLang = language;
      if (stt.detected_language) {
        const probText =
          stt.language_probability !== null
            ? ` (${(stt.language_probability * 100).toFixed(0)}%)`
            : "";
        setDetectedSpeechLang(`${stt.detected_language}${probText}`);
        if (["en-IN", "hi-IN", "kn-IN", "te-IN"].includes(stt.detected_language)) {
          replyLang = stt.detected_language;
          setLanguage(stt.detected_language);
        }
      }

      if (!stt.transcript.trim()) {
        setError("Sarvam Saaras returned an empty transcript for this audio.");
        setBusy(false);
        setStatusLabel(null);
        return;
      }

      await handleSendText(stt.transcript, replyLang, stt.audio_url);
    } catch (err) {
      setBusy(false);
      setStatusLabel(null);
      if (err instanceof ApiClientError && err.status === 503) {
        setSpeechNotice(
          `Sarvam Saaras STT unavailable: ${err.message} You can still test the agent using text or scenario buttons below.`
        );
      } else {
        setError(err instanceof Error ? err.message : "Speech transcription failed.");
      }
    }
  };

  const selectedLoan = loans.find((l) => l.id === selectedLoanId);
  const borrower = session?.borrower_profile ||
    selectedLoan || {
      name: "Ramesh",
      account_id: "LN-2026-8841",
      loan_type: "STANDARD",
      loan_amount: "₹50,000",
      paid_amount: "₹38,000",
      outstanding_balance: "₹12,000",
      next_repayment_due: "10 December 2026",
    };

  const quickScenarios = buildQuickScenarios(language, borrower.name);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900 tracking-tight">
            Multilingual AI Voice Recovery Agent
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Select a borrower from your Loan Ledger, upload or record their voice clip, and let the agent handle the call.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-slate-500">Language:</span>
          <select
            value={language}
            disabled={busy}
            onChange={(e) => {
              const nextLang = e.target.value;
              setLanguage(nextLang);
              if (turns.length <= 1) {
                startNewCall(nextLang, selectedLoanId);
              }
            }}
            className="text-sm border border-slate-300 rounded-md px-3 py-2 bg-white text-slate-800"
          >
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => startNewCall(language, selectedLoanId)}
            disabled={busy}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 cursor-pointer disabled:opacity-50"
          >
            <RotateCcw className="w-4 h-4" />
            Start New Call
          </button>
        </div>
      </div>

      {/* Borrower Selector Bar (from Desktop/loan_ledger_new) */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center gap-3">
        <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
          Select Borrower ({loans.length} open):
        </div>
        <select
          value={selectedLoanId}
          disabled={busy}
          onChange={(e) => {
            const nextId = e.target.value;
            setSelectedLoanId(nextId);
            startNewCall(language, nextId);
          }}
          className="text-sm border border-slate-300 rounded-md px-3 py-2 bg-white text-slate-900 min-w-[260px] flex-1 max-w-md"
        >
          {loans.length === 0 ? (
            <option value="">Default Mock Borrower (Ramesh)</option>
          ) : (
            loans.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name} — {l.outstanding_balance} due ({l.loan_type}, given {l.loan_amount})
              </option>
            ))
          )}
        </select>

        <button
          type="button"
          onClick={() => refreshLedger(true)}
          disabled={busy}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-300 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Sync Ledger
        </button>

        <span className="text-[11px] font-mono px-2.5 py-1 rounded bg-slate-100 text-slate-600 ml-auto">
          Source: {ledgerSource}
        </span>
      </div>

      {speechNotice && (
        <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{speechNotice}</span>
        </div>
      )}

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-800">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left column: Borrower ledger, FSM state, and Saved Calls */}
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <PhoneCall className="w-4 h-4 text-blue-600" />
                Borrower Loan Details
              </div>
              <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-blue-50 text-blue-700">
                {borrower.loan_type || "OPEN"}
              </span>
            </div>

            <dl className="grid grid-cols-2 gap-y-2 text-xs">
              <dt className="text-slate-500">Borrower Name</dt>
              <dd className="font-semibold text-slate-900 text-right">{borrower.name}</dd>
              <dt className="text-slate-500">Account ID</dt>
              <dd className="font-mono text-slate-800 text-right">{borrower.account_id}</dd>
              <dt className="text-slate-500">Loan Given</dt>
              <dd className="font-semibold text-slate-900 text-right">{borrower.loan_amount}</dd>
              {borrower.paid_amount && (
                <>
                  <dt className="text-slate-500">Paid So Far</dt>
                  <dd className="font-medium text-emerald-700 text-right">{borrower.paid_amount}</dd>
                </>
              )}
              <dt className="text-slate-500">Outstanding Balance</dt>
              <dd className="font-semibold text-blue-700 text-right">
                {borrower.outstanding_balance}
              </dd>
              <dt className="text-slate-500">Due Date</dt>
              <dd className="font-medium text-slate-900 text-right">
                {borrower.next_repayment_due}
              </dd>
            </dl>
          </div>

          {/* Saved Call History (kept high for quick visibility) */}
          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <History className="w-4 h-4 text-blue-600" />
                Saved Call History ({savedCalls.length})
              </div>
            </div>
            {savedCalls.length === 0 ? (
              <div className="text-xs text-slate-500">No saved calls yet.</div>
            ) : (
              <div className="max-h-52 overflow-y-auto divide-y divide-slate-100">
                {savedCalls.map((c) => {
                  const isCurrent = c.id === conversationId;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => applySavedConversation(c)}
                      className={`w-full text-left py-2 px-2 rounded transition-colors cursor-pointer ${
                        isCurrent ? "bg-blue-50" : "hover:bg-slate-50"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-slate-900 truncate">
                          {c.borrower_name || c.borrower_profile?.name || "Ramesh"}
                        </span>
                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                          {c.state}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 flex items-center justify-between mt-0.5">
                        <span>
                          {c.language} · {c.messages?.length || 0} msgs
                        </span>
                        <span>{new Date(c.updated_at).toLocaleTimeString()}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-3">
            <div className="text-sm font-semibold text-slate-900">
              Call Status (State Machine)
            </div>
            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Current State</span>
                <span className="font-mono font-semibold px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">
                  {session?.state || "GREETING_VERIFY"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Identity Verified</span>
                <span
                  className={`inline-flex items-center gap-1 font-medium ${
                    session?.borrower_verified ? "text-emerald-700" : "text-amber-700"
                  }`}
                >
                  <UserCheck className="w-3.5 h-3.5" />
                  {session?.borrower_verified ? "Verified" : "Unverified"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Human Escalated</span>
                <span
                  className={
                    session?.escalated ? "text-amber-700 font-semibold" : "text-slate-600"
                  }
                >
                  {session?.escalated ? "Yes" : "No"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Do Not Contact</span>
                <span
                  className={`inline-flex items-center gap-1 ${
                    session?.do_not_contact
                      ? "text-red-700 font-semibold"
                      : "text-slate-600"
                  }`}
                >
                  {session?.do_not_contact && <Ban className="w-3.5 h-3.5" />}
                  {session?.do_not_contact ? "Opted Out" : "Active"}
                </span>
              </div>
              {detectedSpeechLang && (
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Detected Speech Lang</span>
                  <span className="font-mono text-slate-800">{detectedSpeechLang}</span>
                </div>
              )}
            </div>

            <div className="border-t border-slate-200 pt-2.5 text-[11px] text-slate-500 space-y-1">
              <div className="flex items-center gap-1 font-medium text-slate-700">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                Active Guardrails
              </div>
              <p>
                Discloses AI identity, protects balance details until verified, escalates disputes/hardship, and respects opt-outs.
              </p>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
              <Volume2 className="w-4 h-4 text-blue-600" />
              Latest Agent Voice Output
            </div>
            <audio ref={audioPlayerRef} controls className="w-full h-9" />
          </div>
        </div>

        {/* Right column: Conversation Transcript & Voice Upload Controls */}
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-lg flex flex-col min-h-[600px]">
          <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <span className="text-sm font-semibold text-slate-900">
              Conversation with {borrower.name}
            </span>
            <div className="flex flex-wrap items-center gap-4">
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={assumeVerified}
                  onChange={(e) => setAssumeVerified(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Skip identity check (for uploaded call clips)
              </label>
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoDetectSpeech}
                  onChange={(e) => setAutoDetectSpeech(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Auto-detect language
              </label>
            </div>
          </div>

          {statusLabel && (
            <div className="px-4 py-2 bg-blue-50 border-b border-blue-100 text-xs font-medium text-blue-700">
              {statusLabel}
            </div>
          )}

          <div className="flex-1 p-4 space-y-3 overflow-y-auto max-h-[460px] bg-slate-50">
            {turns.map((turn, idx) => (
              <div
                key={idx}
                className={`flex ${
                  turn.role === "user" ? "justify-end" : "justify-start"
                }`}
              >
                <div
                  className={`max-w-[85%] rounded-lg px-3.5 py-2.5 text-sm space-y-1.5 ${
                    turn.role === "user"
                      ? "bg-blue-600 text-white"
                      : "bg-white border border-slate-200 text-slate-800"
                  }`}
                >
                  <div className="flex items-center justify-between gap-3 text-[11px] opacity-75">
                    <span className="font-semibold">
                      {turn.role === "user" ? borrower.name : "CallSense AI"}
                    </span>
                    {turn.state && (
                      <span className="font-mono">
                        {turn.state}
                        {turn.response_source ? ` · ${turn.response_source}` : ""}
                      </span>
                    )}
                  </div>
                  <p className="leading-relaxed">{turn.content}</p>
                  {turn.audioUrl && (
                    <audio
                      controls
                      src={resolveAudioUrl(turn.audioUrl)}
                      className="w-full h-8 mt-1"
                    />
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Quick Scenario Simulation Buttons */}
          <div className="px-4 py-2.5 border-t border-slate-200 bg-white">
            <div className="text-[11px] font-medium text-slate-500 mb-1.5">
              Quick Scenario Prompts ({language}):
            </div>
            <div className="flex flex-wrap gap-1.5">
              {quickScenarios.map((sc) => (
                <button
                  key={sc.label}
                  type="button"
                  disabled={busy}
                  onClick={() => handleSendText(sc.text)}
                  className="text-xs px-2.5 py-1 rounded border border-slate-200 bg-slate-50 hover:bg-blue-50 hover:border-blue-200 text-slate-700 cursor-pointer disabled:opacity-50"
                >
                  {sc.label}
                </button>
              ))}
            </div>
          </div>

          {/* Voice + Text Input Bar */}
          <div className="p-4 border-t border-slate-200 bg-white space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <AudioRecorderButton
                onRecorded={handleVoiceAudio}
                onError={setError}
                disabled={busy}
                label="Record Borrower Voice (Mic)"
                filenamePrefix="borrower_voice"
              />

              <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 cursor-pointer">
                <Upload className="w-4 h-4" />
                <span>Upload Borrower Voice (.opus / .wav / .mp3)</span>
                <input
                  type="file"
                  accept="audio/*,.wav,.mp3,.ogg,.flac,.m4a,.webm,.opus"
                  className="hidden"
                  disabled={busy}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleVoiceAudio(f);
                    e.target.value = "";
                  }}
                />
              </label>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSendText(inputText);
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                disabled={busy}
                placeholder={`Type what ${borrower.name} says...`}
                className="flex-1 text-sm border border-slate-300 rounded-md px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <button
                type="submit"
                disabled={busy || !inputText.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
              >
                <Send className="w-4 h-4" />
                Send
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
