"""Multilingual Loan Recovery Conversation Engine with LLM + deterministic state-machine fallback."""

from __future__ import annotations

import os
import uuid
from typing import Any, Dict, List, Optional, Tuple

import httpx
from sarvamai import SarvamAI

from agent.ledger import get_borrower_by_loan_id
from agent.state_machine import (
    SIMULATED_BORROWER,
    RecoveryState,
    StateTransition,
    advance_state,
)
from storage.repository import get_conversation, save_conversation

LANGUAGE_LABELS = {
    "en-IN": "English",
    "hi-IN": "Hindi (Devanagari script)",
    "kn-IN": "Kannada (Kannada script)",
    "te-IN": "Telugu (Telugu script)",
}


def get_llm_status() -> Dict[str, Any]:
    provider = os.getenv("LLM_PROVIDER", "groq").strip().lower()
    groq_key = os.getenv("GROQ_API_KEY", "").strip()
    openai_key = os.getenv("OPENAI_API_KEY", "").strip()
    gemini_key = os.getenv("GEMINI_API_KEY", "").strip()
    sarvam_key = os.getenv("SARVAM_API_KEY", "").strip()

    has_groq = bool(groq_key and not groq_key.startswith("your_"))
    has_openai = bool(openai_key and not openai_key.startswith("your_"))
    has_gemini = bool(gemini_key and not gemini_key.startswith("your_"))
    has_sarvam = bool(sarvam_key and not sarvam_key.startswith("your_"))

    active_provider: Optional[str] = None
    if provider == "groq" and has_groq:
        active_provider = "groq"
    elif provider == "gemini" and has_gemini:
        active_provider = "gemini"
    elif provider == "sarvam" and has_sarvam:
        active_provider = "sarvam"
    elif provider == "openai" and has_openai:
        active_provider = "openai"
    elif has_groq:
        active_provider = "groq"
    elif has_openai:
        active_provider = "openai"
    elif has_gemini:
        active_provider = "gemini"
    elif has_sarvam:
        active_provider = "sarvam"

    return {
        "configured": active_provider is not None,
        "active_provider": active_provider,
    }


def _build_system_prompt(
    language: str, transition: StateTransition, borrower: Dict[str, Any]
) -> str:
    lang_label = LANGUAGE_LABELS.get(language, "English")
    bname = borrower["name"]
    account_block = (
        f"Borrower Account Record (ONLY share AFTER borrower_verified is True):\n"
        f"- Name: {bname}\n"
        f"- Loan Type: {borrower.get('loan_type', 'STANDARD')}\n"
        f"- Loan given: {borrower['loan_amount']}\n"
        f"- Paid so far: {borrower.get('paid_amount', '₹0')}\n"
        f"- Outstanding balance: {borrower['outstanding_balance']}\n"
        f"- Expected due date: {borrower['next_repayment_due']}\n"
        if transition.borrower_verified
        else f"Borrower identity is NOT verified yet. Ask ONLY to confirm if you are speaking with {bname} (do not ask for account numbers, OTPs, or PINs) and do NOT mention loan amount, outstanding balance, or due date."
    )

    return f"""You are CallSense AI, a polite, empathetic multilingual AI voice assistant for a loan ledger application.
Respond concisely (2-4 spoken sentences) in {lang_label}.

Current FSM State: {transition.next_state.value}
Detected Intent: {transition.detected_intent}
borrower_verified: {transition.borrower_verified}
do_not_contact: {transition.do_not_contact}
escalated: {transition.escalated}

{account_block}

Strict Compliance Rules (NEVER violate):
1. Always identify yourself as an AI assistant in the opening or when asked.
2. NEVER reveal loan amounts, balances, or due dates before borrower_verified is True.
3. NEVER invent financial numbers, fees, waivers, or dates not listed above.
4. NEVER threaten, shame, guilt-trip, or pressure the borrower.
5. If the borrower claims payment is already completed (PAYMENT_CLAIMED), NEVER mark the loan as paid based on conversation; ask for a transaction/UTR reference and note that a human specialist will verify ledger reconciliation.
6. If BALANCE_DISPUTE, HARDSHIP_SUPPORT, or HUMAN_ESCALATION, acknowledge calmly and confirm escalation to a human representative.
7. If DO_NOT_CONTACT, immediately confirm you will mark their preference not to receive further calls and end respectfully.
"""


def _classify_intent_with_llm(user_message: str) -> Optional[str]:
    """Use configured LLM (e.g. Groq) for semantic intent detection on natural multilingual speech."""
    status = get_llm_status()
    provider = status["active_provider"]
    if provider != "groq":
        return None
    api_key = os.getenv("GROQ_API_KEY", "").strip()
    model = os.getenv("GROQ_MODEL", "openai/gpt-oss-120b").strip()
    prompt = (
        "Classify the borrower's utterance into EXACTLY ONE of these intents and reply ONLY with JSON {\"intent\": \"...\"}:\n"
        "- do_not_contact (asks to stop calling / not contact again)\n"
        "- human_escalation (asks to speak to a human/manager/agent)\n"
        "- balance_dispute (disputes the loan amount or balance)\n"
        "- payment_claimed (claims they already paid)\n"
        "- hardship (mentions job loss, low income/work, medical issue, financial difficulty)\n"
        "- extension_request (asks for more time, tomorrow, next week/month, adjust/delay)\n"
        "- agree_to_pay (commits/agrees to pay the balance)\n"
        "- identity_confirm (confirms they are Ramesh / speaking)\n"
        "- identity_deny (says wrong number / not Ramesh)\n"
        "- general_inquiry (anything else)"
    )
    try:
        payload: Dict[str, Any] = {
            "model": model,
            "messages": [
                {"role": "system", "content": prompt},
                {"role": "user", "content": user_message[:1200]},
            ],
            "temperature": 0.0,
            "max_tokens": 150,
            "response_format": {"type": "json_object"},
        }
        if "gpt-oss" in model or "qwen" in model:
            payload["reasoning_effort"] = "low"
        resp = httpx.post(
            "https://api.groq.com/openai/v1/chat/completions",
            headers={"Authorization": f"Bearer {api_key}"},
            json=payload,
            timeout=10.0,
        )
        resp.raise_for_status()
        import json as _json
        data = _json.loads(resp.json()["choices"][0]["message"].get("content") or "{}")
        intent = data.get("intent")
        valid = {
            "do_not_contact", "human_escalation", "balance_dispute",
            "payment_claimed", "hardship", "extension_request",
            "agree_to_pay", "identity_confirm", "identity_deny", "general_inquiry",
        }
        return intent if intent in valid else None
    except Exception:
        return None


def _call_llm(
    language: str,
    transition: StateTransition,
    history: List[Dict[str, Any]],
    borrower: Dict[str, Any],
) -> Tuple[Optional[str], Optional[str], Optional[str]]:
    status = get_llm_status()
    provider = status["active_provider"]
    if not provider:
        return None, None, None

    system_prompt = _build_system_prompt(language, transition, borrower)
    chat_messages = [{"role": "system", "content": system_prompt}]
    for m in history[-8:]:
        role = "assistant" if m["role"] == "assistant" else "user"
        chat_messages.append({"role": role, "content": m["content"]})

    try:
        if provider == "groq":
            api_key = os.getenv("GROQ_API_KEY", "").strip()
            model = os.getenv("GROQ_MODEL", "openai/gpt-oss-120b").strip()
            payload: Dict[str, Any] = {
                "model": model,
                "messages": chat_messages,
                "temperature": 0.3,
                "max_tokens": 600,
            }
            if "gpt-oss" in model or "qwen" in model:
                payload["reasoning_effort"] = "low"
            resp = httpx.post(
                "https://api.groq.com/openai/v1/chat/completions",
                headers={"Authorization": f"Bearer {api_key}"},
                json=payload,
                timeout=20.0,
            )
            resp.raise_for_status()
            data = resp.json()
            text = (data["choices"][0]["message"].get("content") or "").strip()
            if not text:
                return None, None, f"GROQ returned empty content for model '{model}'."
            return text, f"groq:{model}", None

        if provider == "openai":
            api_key = os.getenv("OPENAI_API_KEY", "").strip()
            base_url = os.getenv("OPENAI_BASE_URL", "https://api.openai.com/v1").rstrip("/")
            model = os.getenv("OPENAI_MODEL", "gpt-4o-mini").strip()
            resp = httpx.post(
                f"{base_url}/chat/completions",
                headers={"Authorization": f"Bearer {api_key}"},
                json={"model": model, "messages": chat_messages, "temperature": 0.3, "max_tokens": 250},
                timeout=20.0,
            )
            resp.raise_for_status()
            data = resp.json()
            text = data["choices"][0]["message"]["content"].strip()
            return text, f"openai:{model}", None

        if provider == "gemini":
            api_key = os.getenv("GEMINI_API_KEY", "").strip()
            model = os.getenv("GEMINI_MODEL", "gemini-2.0-flash").strip()
            contents = [
                {
                    "role": "model" if m["role"] == "assistant" else "user",
                    "parts": [{"text": m["content"]}],
                }
                for m in history[-8:]
            ]
            resp = httpx.post(
                f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
                params={"key": api_key},
                json={
                    "systemInstruction": {"parts": [{"text": system_prompt}]},
                    "contents": contents,
                    "generationConfig": {"temperature": 0.3, "maxOutputTokens": 250},
                },
                timeout=20.0,
            )
            resp.raise_for_status()
            data = resp.json()
            text = data["candidates"][0]["content"]["parts"][0]["text"].strip()
            return text, f"gemini:{model}", None

        if provider == "sarvam":
            api_key = os.getenv("SARVAM_API_KEY", "").strip()
            client = SarvamAI(api_subscription_key=api_key)
            resp = client.chat.completions(
                messages=chat_messages,
                model="sarvam-105b-conversations",
                temperature=0.3,
                max_tokens=250,
            )
            text = resp.choices[0].message.content.strip()
            return text, "sarvam:sarvam-105b-conversations", None
    except httpx.HTTPStatusError as exc:
        err_detail = exc.response.text[:200] if exc.response is not None else str(exc)
        return None, None, f"{provider.upper()} API error ({exc.response.status_code}): {err_detail}"
    except Exception as exc:
        return None, None, f"{provider.upper()} API request failed: {exc}"

    return None, None, None


def _deterministic_response(
    language: str, transition: StateTransition, borrower: Dict[str, Any]
) -> str:
    state = transition.next_state
    intent = transition.detected_intent
    bname = borrower["name"]
    loan_amt = borrower["loan_amount"]
    out_bal = borrower["outstanding_balance"]
    due_dt = borrower["next_repayment_due"]

    templates: Dict[str, Dict[RecoveryState, str]] = {
        "en-IN": {
            RecoveryState.GREETING_VERIFY: (
                "Hello, I am CallSense, an AI voice assistant calling regarding your loan ledger account. "
                f"Before we discuss any account details, could you please confirm if I am speaking with {bname}?"
            ),
            RecoveryState.ACCOUNT_OVERVIEW: (
                f"Thank you for verifying, {bname}. On your loan of {loan_amt}, "
                f"the current outstanding balance is {out_bal}, with your next repayment due on "
                f"{due_dt}. How would you like to proceed today?"
            ),
            RecoveryState.PAYMENT_COMMITMENT: (
                f"Thank you, {bname}. I have noted your commitment toward the {out_bal} "
                f"balance due on {due_dt}. Your account status will be updated only once the payment clears on the ledger."
            ),
            RecoveryState.EXTENSION_REQUEST: (
                f"I understand you are requesting extra time for the {due_dt} due date. "
                "I have logged your extension request for review, and a human specialist can confirm any revised schedule with you."
            ),
            RecoveryState.PAYMENT_CLAIMED: (
                "Thank you for letting us know you already made the payment. Please note I cannot mark a repayment as completed solely from this call; "
                "I am escalating this with a request for your UTR or transaction reference so our team can reconcile your ledger."
            ),
            RecoveryState.HARDSHIP_SUPPORT: (
                "I am sorry to hear you are experiencing financial difficulty. There is no pressure on this call—I have noted your hardship situation "
                "and am escalating your account to a human support specialist to discuss respectful restructuring options."
            ),
            RecoveryState.BALANCE_DISPUTE: (
                f"I understand you are disputing the {out_bal} outstanding balance. "
                "I have paused collection reminders and escalated your dispute to a human representative for a full statement check."
            ),
            RecoveryState.HUMAN_ESCALATION: (
                "Of course. I am transferring your request to a human representative right away so they can assist you directly."
            ),
            RecoveryState.DO_NOT_CONTACT: (
                "I completely respect your request. I have updated your preference so you will not receive further automated calls from us. Thank you and goodbye."
            ),
        },
        "hi-IN": {
            RecoveryState.GREETING_VERIFY: (
                "नमस्ते, मैं CallSense AI वॉइस असिस्टेंट हूँ और आपके लोन खाते के संबंध में बात कर रहा हूँ। "
                f"किसी भी खाते की जानकारी साझा करने से पहले, कृपया पुष्टि करें कि क्या मैं {bname} जी से बात कर रहा हूँ?"
            ),
            RecoveryState.ACCOUNT_OVERVIEW: (
                f"पुष्टि करने के लिए धन्यवाद, {bname} जी। आपके {loan_amt} के लोन पर "
                f"वर्तमान बकाया राशि {out_bal} है और देय तिथि {due_dt} है। "
                "आप इस भुगतान के बारे में कैसे आगे बढ़ना चाहेंगे?"
            ),
            RecoveryState.PAYMENT_COMMITMENT: (
                f"धन्यवाद, {bname} जी। मैंने {due_dt} तक {out_bal} के भुगतान की आपकी सहमति दर्ज कर ली है। "
                "लेजर में भुगतान प्राप्त होने के बाद ही खाता अपडेट किया जाएगा।"
            ),
            RecoveryState.EXTENSION_REQUEST: (
                f"मैं समझता हूँ कि आपको {due_dt} की देय तिथि के लिए अतिरिक्त समय चाहिए। "
                "मैंने आपका एक्सटेंशन अनुरोध दर्ज कर लिया है, और हमारे मानव प्रतिनिधि समीक्षा के बाद नई तिथि की पुष्टि करेंगे।"
            ),
            RecoveryState.PAYMENT_CLAIMED: (
                "यह बताने के लिए धन्यवाद कि आपने भुगतान कर दिया है। कृपया ध्यान दें कि मैं केवल कॉल के आधार पर भुगतान को पूर्ण चिह्नित नहीं कर सकता; "
                "मैं इसे मानव टीम को भेज रहा हूँ ताकि वे आपके UTR या ट्रांजैक्शन संदर्भ से लेजर की जांच कर सकें।"
            ),
            RecoveryState.HARDSHIP_SUPPORT: (
                "आपकी आर्थिक कठिनाई के बारे में सुनकर दुख हुआ। कृपया किसी दबाव में न रहें—मैंने आपकी स्थिति दर्ज कर ली है "
                "और उपयुक्त सहायता विकल्पों के लिए आपके मामले को मानव विशेषज्ञ के पास भेज रहा हूँ।"
            ),
            RecoveryState.BALANCE_DISPUTE: (
                f"मैं समझता हूँ कि आप {out_bal} की बकाया राशि पर आपत्ति जता रहे हैं। "
                "मैंने रिमाइंडर रोक दिए हैं और जांच के लिए यह मामला मानव प्रतिनिधि को सौंप दिया है।"
            ),
            RecoveryState.HUMAN_ESCALATION: (
                "जी बिल्कुल। मैं तुरंत आपका अनुरोध एक मानव प्रतिनिधि को स्थानांतरित कर रहा हूँ ताकि वे आपकी सीधी सहायता कर सकें।"
            ),
            RecoveryState.DO_NOT_CONTACT: (
                "मैं आपके अनुरोध का पूरा सम्मान करता हूँ। मैंने आपकी प्राथमिकता अपडेट कर दी है और अब आपको आगे कोई कॉल नहीं किया जाएगा। धन्यवाद।"
            ),
        },
        "kn-IN": {
            RecoveryState.GREETING_VERIFY: (
                "ನಮಸ್ಕಾರ, ನಾನು CallSense AI ಧ್ವನಿ ಸಹಾಯಕ. ನಿಮ್ಮ ಸಾಲದ ಖಾತೆಯ ಕುರಿತು ಕರೆ ಮಾಡುತ್ತಿದ್ದೇನೆ. "
                f"ಖಾತೆಯ ವಿವರಗಳನ್ನು ಹಂಚಿಕೊಳ್ಳುವ ಮೊದಲು, ದಯವಿಟ್ಟು ನಾನು {bname} ಅವರೊಂದಿಗೆ ಮಾತನಾಡುತ್ತಿದ್ದೇನೆಯೇ ಎಂದು ಖಚಿತಪಡಿಸಿ?"
            ),
            RecoveryState.ACCOUNT_OVERVIEW: (
                f"ದೃಢೀಕರಿಸಿದ್ದಕ್ಕೆ ಧನ್ಯವಾದಗಳು, {bname} ಅವರೇ. ನಿಮ್ಮ {loan_amt} ಸಾಲದಲ್ಲಿ ಪ್ರಸ್ತುತ ಬಾಕಿ ಮೊತ್ತ "
                f"{out_bal} ಆಗಿದ್ದು, ಪಾವತಿ ದಿನಾಂಕ {due_dt} ಆಗಿದೆ. "
                "ಇದರ ಕುರಿತು ನೀವು ಹೇಗೆ ಮುಂದುವರಿಯಲು ಬಯಸುತ್ತೀರಿ?"
            ),
            RecoveryState.PAYMENT_COMMITMENT: (
                f"ಧನ್ಯವಾದಗಳು, {bname} ಅವರೇ. {due_dt} ರೊಳಗೆ {out_bal} ಪಾವತಿಸುವ ನಿಮ್ಮ ಒಪ್ಪಿಗೆಯನ್ನು ದಾಖಲಿಸಿದ್ದೇನೆ. "
                "ಲೆಡ್ಜರ್‌ನಲ್ಲಿ ಪಾವತಿ ದೃಢಪಟ್ಟ ನಂತರವೇ ಖಾತೆಯನ್ನು ನವೀಕರಿಸಲಾಗುತ್ತದೆ."
            ),
            RecoveryState.EXTENSION_REQUEST: (
                f"{due_dt} ರ ಪಾವತಿ ದಿನಾಂಕವನ್ನು ಮುಂದೂಡಲು ನೀವು ಹೆಚ್ಚಿನ ಸಮಯ ಕೇಳುತ್ತಿರುವುದನ್ನು ನಾನು ಅರ್ಥಮಾಡಿಕೊಂಡಿದ್ದೇನೆ. "
                "ನಿಮ್ಮ ವಿಸ್ತರಣೆ ವಿನಂತಿಯನ್ನು ದಾಖಲಿಸಲಾಗಿದೆ ಮತ್ತು ಮಾನವ ಪ್ರತಿನಿಧಿ ಪರಿಶೀಲಿಸಿ ತಿಳಿಸುತ್ತಾರೆ."
            ),
            RecoveryState.PAYMENT_CLAIMED: (
                "ನೀವು ಈಗಾಗಲೇ ಪಾವತಿ ಮಾಡಿದ್ದೀರಿ ಎಂದು ತಿಳಿಸಿದ್ದಕ್ಕೆ ಧನ್ಯವಾದಗಳು. ಕೇವಲ ಈ ಕರೆಯ ಆಧಾರದ ಮೇಲೆ ಪಾವತಿಯನ್ನು ಪೂರ್ಣಗೊಂಡಿದೆ ಎಂದು ಗುರುತಿಸಲು ಸಾಧ್ಯವಿಲ್ಲ; "
                "ನಿಮ್ಮ UTR ಅಥವಾ ವಹಿವಾಟು ಸಂಖ್ಯೆಯನ್ನು ಪರಿಶೀಲಿಸಲು ನಾನು ಇದನ್ನು ಮಾನವ ತಂಡಕ್ಕೆ ವರ್ಗಾಯಿಸುತ್ತಿದ್ದೇನೆ."
            ),
            RecoveryState.HARDSHIP_SUPPORT: (
                "ನಿಮ್ಮ ಆರ್ಥಿಕ ತೊಂದರೆಯ ಬಗ್ಗೆ ಕೇಳಿ ವಿಷಾದವಾಯಿತು. ದಯವಿಟ್ಟು ಯಾವುದೇ ಒತ್ತಡಕ್ಕೆ ಒಳಗಾಗಬೇಡಿ—ನಾನು ನಿಮ್ಮ ಪರಿಸ್ಥಿತಿಯನ್ನು ದಾಖಲಿಸಿದ್ದೇನೆ "
                "ಮತ್ತು ನೆರವಿನ ಆಯ್ಕೆಗಳಿಗಾಗಿ ನಿಮ್ಮ ಖಾತೆಯನ್ನು ಮಾನವ ತಜ್ಞರಿಗೆ ವರ್ಗಾಯಿಸುತ್ತಿದ್ದೇನೆ."
            ),
            RecoveryState.BALANCE_DISPUTE: (
                f"{out_bal} ಬಾಕಿ ಮೊತ್ತದ ಬಗ್ಗೆ ನಿಮ್ಮ ಆಕ್ಷೇಪಣೆಯನ್ನು ನಾನು ದಾಖಲಿಸಿದ್ದೇನೆ. "
                "ಕರೆ ಜ್ಞಾಪನೆಗಳನ್ನು ತಾತ್ಕಾಲಿಕವಾಗಿ ನಿಲ್ಲಿಸಲಾಗಿದೆ ಮತ್ತು ಸಂಪೂರ್ಣ ಪರಿಶೀಲನೆಗಾಗಿ ಮಾನವ ಪ್ರತಿನಿಧಿಗೆ ವರ್ಗಾಯಿಸಲಾಗಿದೆ."
            ),
            RecoveryState.HUMAN_ESCALATION: (
                "ಖಂಡಿತ. ನಿಮಗೆ ನೇರವಾಗಿ ಸಹಾಯ ಮಾಡಲು ನಾನು ತಕ್ಷಣ ನಿಮ್ಮ ವಿನಂತಿಯನ್ನು ಮಾನವ ಪ್ರತಿನಿಧಿಗೆ ವರ್ಗಾಯಿಸುತ್ತಿದ್ದೇನೆ."
            ),
            RecoveryState.DO_NOT_CONTACT: (
                "ನಿಮ್ಮ ವಿನಂತಿಯನ್ನು ನಾನು ಸಂಪೂರ್ಣವಾಗಿ ಗೌರವಿಸುತ್ತೇನೆ. ಇನ್ನು ಮುಂದೆ ನಿಮಗೆ ಯಾವುದೇ ಕರೆಗಳು ಬರದಂತೆ ನಿಮ್ಮ ಆದ್ಯತೆಯನ್ನು ನವೀಕರಿಸಿದ್ದೇನೆ. ಧನ್ಯವಾದಗಳು."
            ),
        },
        "te-IN": {
            RecoveryState.GREETING_VERIFY: (
                "నమస్కారం, నేను CallSense AI వాయిస్ అసిస్టెంట్‌ను. మీ లోన్ ఖాతా గురించి మాట్లాడుతున్నాను. "
                f"ఖాతా వివరాలు చెప్పే ముందు, దయచేసి నేను {bname} గారితో మాట్లాడుతున్నానా అని నిర్ధారించగలరా?"
            ),
            RecoveryState.ACCOUNT_OVERVIEW: (
                f"ధన్యవాదాలు {bname} గారు. మీ {loan_amt} లోన్‌పై ప్రస్తుత బకాయి {out_bal}, "
                f"చెల్లింపు తేదీ {due_dt}. మీరు దీనిపై ఎలా ముందుకు వెళ్లాలనుకుంటున్నారు?"
            ),
            RecoveryState.PAYMENT_COMMITMENT: (
                f"ధన్యవాదాలు {bname} గారు. {due_dt} లోపు {out_bal} చెల్లిస్తానని మీరు తెలిపిన సమాచారాన్ని నమోదు చేశాను. "
                "లెడ్జర్‌లో చెల్లింపు నిర్ధారణ అయిన తర్వాతే ఖాతా అప్‌డేట్ చేయబడుతుంది."
            ),
            RecoveryState.EXTENSION_REQUEST: (
                f"{due_dt} తేదీకి అదనపు సమయం కావాలని మీరు అభ్యర్థించడాన్ని అర్థం చేసుకున్నాను. "
                "మీ పొడిగింపు అభ్యర్థనను నమోదు చేశాము, మా ప్రతినిధి సమీక్షించి మీకు తెలియజేస్తారు."
            ),
            RecoveryState.PAYMENT_CLAIMED: (
                "మీరు ఇప్పటికే చెల్లింపు చేశారని తెలిపినందుకు ధన్యవాదాలు. కేవలం ఈ కాల్ ఆధారంగా చెల్లింపు పూర్తయినట్లు గుర్తించలేము; "
                "మీ UTR లేదా ట్రాన్సాక్షన్ రిఫరెన్స్ పరిశీలించడానికి మా హ్యూమన్ టీమ్‌కు పంపిస్తున్నాను."
            ),
            RecoveryState.HARDSHIP_SUPPORT: (
                "మీ ఆర్థిక ఇబ్బందుల గురించి విని చింతిస్తున్నాము. దయచేసి ఎలాంటి ఒత్తిడికి లోనుకాకండి—మీ పరిస్థితిని నమోదు చేశాము "
                "మరియు తగిన సహాయం కోసం హ్యూమన్ స్పెషలిస్ట్‌కు మీ ఖాతాను బదిలీ చేస్తున్నాము."
            ),
            RecoveryState.BALANCE_DISPUTE: (
                f"{out_bal} బకాయి మొత్తంపై మీ అభ్యంతరాన్ని నమోదు చేశాము. "
                "కాల్ రిమైండర్‌లను తాత్కాలికంగా నిలిపివేసి, పూర్తి పరిశీలన కోసం హ్యూమన్ ప్రతినిధికి బదిలీ చేస్తున్నాము."
            ),
            RecoveryState.HUMAN_ESCALATION: (
                "తప్పకుండా. మీకు నేరుగా సహాయం చేయడానికి వెంటనే మీ అభ్యర్థనను హ్యూమన్ ప్రతినిధికి బదిలీ చేస్తున్నాను."
            ),
            RecoveryState.DO_NOT_CONTACT: (
                "మీ అభ్యర్థనను పూర్తిగా గౌరవిస్తున్నాము. ఇకపై మీకు మా నుండి ఆటోమేటెడ్ కాల్స్ రాకుండా ప్రాధాన్యతను అప్‌డేట్ చేశాము. ధన్యవాదాలు."
            ),
        },
    }

    if state == RecoveryState.GREETING_VERIFY and intent == "identity_deny":
        deny_map = {
            "en-IN": f"I apologize for the inconvenience. Since I could not verify {bname}, I will not share any account details and will close this call respectfully.",
            "hi-IN": f"असुविधा के लिए क्षमा करें। {bname} जी की पुष्टि न होने के कारण मैं कोई खाता विवरण साझा नहीं करूँगा। धन्यवाद।",
            "kn-IN": f"ತೊಂದರೆಗೆ ಕ್ಷಮಿಸಿ. {bname} ಅವರ ಗುರುತು ದೃಢಪಡದ ಕಾರಣ ನಾನು ಯಾವುದೇ ಖಾತೆ ವಿವರಗಳನ್ನು ಹಂಚಿಕೊಳ್ಳುವುದಿಲ್ಲ. ಧನ್ಯವಾದಗಳು.",
            "te-IN": f"అసౌకర్యానికి క్షమించండి. {bname} గారి గుర్తింపు నిర్ధారణ కానందున నేను ఖాతా వివరాలు పంచుకోలేను. ధన్యవాదాలు.",
        }
        return deny_map.get(language, deny_map["en-IN"])

    lang_templates = templates.get(language, templates["en-IN"])
    return lang_templates.get(state, lang_templates[RecoveryState.ACCOUNT_OVERVIEW])


def process_agent_turn(
    conversation_id: Optional[str],
    user_message: str,
    language: str = "en-IN",
    action: str = "message",
    assume_verified: bool = False,
    loan_id: Optional[str] = None,
    user_audio_url: Optional[str] = None,
) -> Dict[str, Any]:
    """Process a user turn (or start/reset a conversation) through the recovery FSM."""
    from agent.state_machine import classify_intent

    lang = language if language in LANGUAGE_LABELS else "en-IN"

    if action == "start" or not conversation_id:
        borrower = get_borrower_by_loan_id(loan_id)
        cid = conversation_id or str(uuid.uuid4())
        initial_state = (
            RecoveryState.ACCOUNT_OVERVIEW if assume_verified else RecoveryState.GREETING_VERIFY
        )
        conv = {
            "id": cid,
            "loan_id": borrower["id"],
            "borrower_name": borrower["name"],
            "borrower_profile": borrower,
            "language": lang,
            "state": initial_state.value,
            "borrower_verified": assume_verified,
            "do_not_contact": False,
            "escalated": False,
            "messages": [],
        }
        greeting_transition = StateTransition(
            next_state=initial_state,
            detected_intent="session_start",
            borrower_verified=assume_verified,
            do_not_contact=False,
            escalated=False,
        )
        llm_text, llm_model, llm_error = _call_llm(lang, greeting_transition, [], borrower)
        if llm_text:
            reply_text = llm_text
            response_source = llm_model or "llm"
            service_notice = None
        else:
            reply_text = _deterministic_response(lang, greeting_transition, borrower)
            response_source = "state_machine_fallback"
            service_notice = (
                f"{llm_error} Using compliant deterministic state-machine fallback."
                if llm_error
                else (
                    "No LLM API key configured (GROQ_API_KEY / OPENAI_API_KEY / GEMINI_API_KEY / SARVAM_API_KEY). "
                    "Using compliant deterministic state-machine response."
                )
            )

        conv["messages"].append(
            {
                "role": "assistant",
                "content": reply_text,
                "state": greeting_transition.next_state.value,
                "intent": "session_start",
                "response_source": response_source,
            }
        )
        saved = save_conversation(conv)
        return {
            **saved,
            "reply": reply_text,
            "detected_intent": "session_start",
            "response_source": response_source,
            "service_notice": service_notice,
            "borrower_profile": borrower,
        }

    existing = get_conversation(conversation_id)
    if not existing:
        borrower = get_borrower_by_loan_id(loan_id)
        existing = {
            "id": conversation_id,
            "loan_id": borrower["id"],
            "borrower_name": borrower["name"],
            "borrower_profile": borrower,
            "language": lang,
            "state": RecoveryState.GREETING_VERIFY.value,
            "borrower_verified": False,
            "do_not_contact": False,
            "escalated": False,
            "messages": [],
        }
    else:
        resolved_loan_id = loan_id or existing.get("loan_id")
        borrower = existing.get("borrower_profile") or get_borrower_by_loan_id(resolved_loan_id)
        if loan_id and loan_id != existing.get("loan_id"):
            borrower = get_borrower_by_loan_id(loan_id)
            existing["loan_id"] = borrower["id"]
            existing["borrower_name"] = borrower["name"]
            existing["borrower_profile"] = borrower

    existing["language"] = lang
    current_state = RecoveryState(existing["state"])
    is_verified = bool(existing["borrower_verified"]) or assume_verified

    user_msg_obj: Dict[str, Any] = {
        "role": "user",
        "content": user_message,
        "language": lang,
    }
    if user_audio_url:
        user_msg_obj["audioUrl"] = user_audio_url
    existing["messages"].append(user_msg_obj)

    override_intent = None
    if classify_intent(user_message, borrower_name=borrower["name"]) == "general_inquiry":
        override_intent = _classify_intent_with_llm(user_message)

    transition = advance_state(
        current_state=current_state,
        user_text=user_message,
        borrower_verified=is_verified,
        do_not_contact=bool(existing["do_not_contact"]),
        escalated=bool(existing["escalated"]),
        override_intent=override_intent,
        borrower_name=borrower["name"],
    )

    llm_text, llm_model, llm_error = _call_llm(lang, transition, existing["messages"], borrower)
    if llm_text:
        # Safety post-guardrail: if unverified, never allow leaked account numbers
        raw_loan_num = borrower["loan_amount"].replace("₹", "")
        raw_bal_num = borrower["outstanding_balance"].replace("₹", "")
        if not transition.borrower_verified and (
            raw_loan_num in llm_text
            or (raw_bal_num != "0" and raw_bal_num in llm_text)
        ):
            reply_text = _deterministic_response(lang, transition, borrower)
            response_source = "state_machine_safety_override"
            service_notice = "Safety guardrail prevented unverified account detail disclosure."
        else:
            reply_text = llm_text
            response_source = llm_model or "llm"
            service_notice = None
    else:
        reply_text = _deterministic_response(lang, transition, borrower)
        response_source = "state_machine_fallback"
        service_notice = (
            f"{llm_error} Using compliant deterministic state-machine fallback."
            if llm_error
            else (
                "No LLM API key configured (GROQ_API_KEY / OPENAI_API_KEY / GEMINI_API_KEY / SARVAM_API_KEY). "
                "Using compliant deterministic state-machine response."
            )
        )

    existing["state"] = transition.next_state.value
    existing["borrower_verified"] = transition.borrower_verified
    existing["do_not_contact"] = transition.do_not_contact
    existing["escalated"] = transition.escalated
    existing["borrower_profile"] = borrower
    existing["loan_id"] = borrower["id"]
    existing["borrower_name"] = borrower["name"]
    existing["messages"].append(
        {
            "role": "assistant",
            "content": reply_text,
            "state": transition.next_state.value,
            "intent": transition.detected_intent,
            "response_source": response_source,
        }
    )

    saved = save_conversation(existing)
    return {
        **saved,
        "reply": reply_text,
        "detected_intent": transition.detected_intent,
        "response_source": response_source,
        "service_notice": service_notice,
        "borrower_profile": borrower,
    }
