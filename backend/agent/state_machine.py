"""Finite state machine and intent detection for the simulated loan recovery agent."""

from __future__ import annotations

import re
from dataclasses import dataclass
from enum import Enum
from typing import Dict, List, Optional


class RecoveryState(str, Enum):
    GREETING_VERIFY = "GREETING_VERIFY"
    ACCOUNT_OVERVIEW = "ACCOUNT_OVERVIEW"
    PAYMENT_COMMITMENT = "PAYMENT_COMMITMENT"
    EXTENSION_REQUEST = "EXTENSION_REQUEST"
    PAYMENT_CLAIMED = "PAYMENT_CLAIMED"
    HARDSHIP_SUPPORT = "HARDSHIP_SUPPORT"
    BALANCE_DISPUTE = "BALANCE_DISPUTE"
    HUMAN_ESCALATION = "HUMAN_ESCALATION"
    DO_NOT_CONTACT = "DO_NOT_CONTACT"


SIMULATED_BORROWER: Dict[str, str] = {
    "name": "Ramesh",
    "account_id": "LN-2026-8841",
    "loan_amount": "₹50,000",
    "outstanding_balance": "₹12,000",
    "next_repayment_due": "10 December 2026",
}


@dataclass
class StateTransition:
    next_state: RecoveryState
    detected_intent: str
    borrower_verified: bool
    do_not_contact: bool
    escalated: bool


_PATTERNS = {
    "do_not_contact": [
        r"\b(stop calling|don'?t call|do not call|stop contacting|unsubscribe|opt out|never call)\b",
        r"(कॉल मत|फ़ोन मत|फोन मत|बंद करो|कॉल बंद|दोबारा कॉल)",
        r"(ಕರೆ ಮಾಡಬೇಡಿ|ಫೋನ್ ಮಾಡಬೇಡಿ|ಕರೆ ನಿಲ್ಲಿಸಿ)",
        r"(ఫోన్\s*చేయొద్దు|ఫోన్\s*చేసి\s*పోవద్ద|కాల్\s*చేయకండి|ఫోన్\s*చేయకండి|కాల్\s*ఆపండి)",
    ],
    "human_escalation": [
        r"\b(human|agent|representative|manager|supervisor|real person|speak to someone|talk to a person)\b",
        r"(इंसान|एजेंट|प्रतिनिधि|मैनेजर|अधिकारी|किसी व्यक्ति से बात)",
        r"(ಮಾನವ|ಏಜೆಂಟ್|ಪ್ರತಿನಿಧಿ|ಮ್ಯಾನೇಜರ್|ವ್ಯಕ್ತಿಯೊಂದಿಗೆ ಮಾತನಾಡ)",
        r"(మనిషి|ప్రతినిధి|మేనేజర్|అధికారితో మాట్లాడ)",
    ],
    "balance_dispute": [
        r"\b(dispute|wrong amount|incorrect balance|not ₹?12|never took|wrong balance|mismatch|overcharged)\b",
        r"(गलत|विवाद|सही नहीं|इतना नहीं|बकाया गलत|हिसाब गलत)",
        r"(ತಪ್ಪು|ವಿವಾದ|ಸರಿಯಿಲ್ಲ|ಬಾಕಿ ತಪ್ಪು)",
        r"(తప్పు|వివాదం|సరికాదు|లెక్క తప్పు)",
    ],
    "payment_claimed": [
        r"\b(already paid|paid already|payment done|completed payment|sent the money|paid yesterday|paid last week|utr)\b",
        r"(पहले ही दे|भुगतान कर दिया|पैसे भेज दिए|दे चुका|जमा कर दिया|पेमेंट हो गया)",
        r"(ಈಗಾಗಲೇ ಪಾವತಿ|ಹಣ ಕಳುಹಿಸಿದ್ದೇನೆ|ಪಾವತಿ ಮಾಡಿದ್ದೇನೆ|ಕಟ್ಟಿದ್ದೇನೆ)",
        r"(ఇప్పటికే కట్టాను|పంపించాను|చెల్లించాను|పేమెంట్ అయిపోయింది)",
    ],
    "hardship": [
        r"\b(hardship|lost my job|unemployed|medical|hospital|emergency|no money|financial difficulty|struggling|cannot afford|can't afford)\b",
        r"(तंगी|नौकरी|बीमार|अस्पताल|मजबूरी|कठिनाई|पैसे नहीं|मुश्किल)",
        r"(ಕಷ್ಟ|ಕೆಲಸ ಇಲ್ಲ|ಆರೋಗ್ಯ|ಆಸ್ಪತ್ರೆ|ಹಣ ಇಲ್ಲ|ತೊಂದರೆ)",
        r"(కష్టం|పని లేదు|డ్యూటీలు.*తక్కువ|ఆసుపత్రి|డబ్బులు లేవు|ఇబ్బంది)",
    ],
    "extension_request": [
        r"\b(extension|extend|more time|next month|few days|postpone|delay|later|reschedule)\b",
        r"(समय चाहिए|मोहलत|अगले महीने|कुछ दिन|तारीख बढ़ा|बाद में)",
        r"(ಸಮಯ ಬೇಕು|ಮುಂದಿನ ತಿಂಗಳು|ಕೆಲವು ದಿನ|ಮುಂದೂಡಿ|ನಂತರ)",
        r"(సమయం కావాలి|తర్వాత|రేపు పొద్దున్న|వచ్చే నెల|కొన్ని రోజులు|అడ్జస్ట్)",
    ],
    "agree_to_pay": [
        r"\b(will pay|i'll pay|agree to pay|pay now|pay on time|pay by|send payment|okay i will pay|yes i can pay|make the payment)\b",
        r"(भुगतान करूंगा|भर दूंगा|दे दूंगा|पेमेंट कर दूंगा|पैसे दे दूंगा|ठीक है मैं भर)",
        r"(ಪಾವತಿಸುತ್ತೇನೆ|ಕಟ್ಟುತ್ತೇನೆ|ಹಣ ನೀಡುತ್ತೇನೆ|ಸರಿ ನಾನು ಪಾವತಿ)",
        r"(పంపిస్తాను|కడతాను|చెల్లిస్తాను|ఇస్తాను)",
    ],
    "identity_confirm": [
        r"\b(yes|yeah|speaking|this is ramesh|i am ramesh|ramesh|confirmed|correct|that'?s me|haan|ji)\b",
        r"(हाँ|हां|जी|मैं रमेश|रमेश बोल|बोल रहा|सही है)",
        r"(ಹೌದು|ನಾನು ರಮೇಶ್|ರಮೇಶ್ ಮಾತನಾಡ|ಸರಿ)",
        r"(అవును|నేను రమేష్|రమేష్ మాట్లాడుతున్నాను)",
    ],
    "identity_deny": [
        r"\b(wrong number|not ramesh|no i am not|don't know ramesh)\b",
        r"(गलत नंबर|रमेश नहीं|मैं रमेश नहीं)",
        r"(ತಪ್ಪು ಸಂಖ್ಯೆ|ನಾನು ರಮೇಶ್ ಅಲ್ಲ)",
        r"(తప్పు నంబర్|నేను రమేష్ కాదు)",
    ],
}


def classify_intent(text: str, borrower_name: Optional[str] = None) -> str:
    lowered = text.lower().strip()
    priority_order = [
        "do_not_contact",
        "human_escalation",
        "balance_dispute",
        "payment_claimed",
        "hardship",
        "extension_request",
        "agree_to_pay",
        "identity_deny",
        "identity_confirm",
    ]
    for intent in priority_order:
        for pat in _PATTERNS[intent]:
            if re.search(pat, lowered, flags=re.IGNORECASE):
                return intent

    # Match the selected borrower's actual name tokens for identity verification
    if borrower_name:
        tokens = [
            t.strip().lower()
            for t in re.split(r"[\s()]+", borrower_name)
            if len(t.strip()) >= 3
        ]
        for tok in tokens:
            if re.search(rf"\b{re.escape(tok)}\b", lowered, flags=re.IGNORECASE):
                return "identity_confirm"

    return "general_inquiry"


def advance_state(
    current_state: RecoveryState,
    user_text: str,
    borrower_verified: bool,
    do_not_contact: bool,
    escalated: bool,
    override_intent: str | None = None,
    borrower_name: str | None = None,
) -> StateTransition:
    regex_intent = classify_intent(user_text, borrower_name=borrower_name)
    intent = (
        regex_intent
        if regex_intent != "general_inquiry"
        else (override_intent or "general_inquiry")
    )

    if do_not_contact or intent == "do_not_contact":
        return StateTransition(
            next_state=RecoveryState.DO_NOT_CONTACT,
            detected_intent="do_not_contact",
            borrower_verified=borrower_verified,
            do_not_contact=True,
            escalated=escalated,
        )

    if intent == "human_escalation":
        return StateTransition(
            next_state=RecoveryState.HUMAN_ESCALATION,
            detected_intent="human_escalation",
            borrower_verified=borrower_verified,
            do_not_contact=False,
            escalated=True,
        )

    # Must verify identity before sharing account details or processing account-specific flows
    if not borrower_verified:
        if intent == "identity_confirm":
            return StateTransition(
                next_state=RecoveryState.ACCOUNT_OVERVIEW,
                detected_intent="identity_confirm",
                borrower_verified=True,
                do_not_contact=False,
                escalated=escalated,
            )
        if intent == "identity_deny":
            return StateTransition(
                next_state=RecoveryState.GREETING_VERIFY,
                detected_intent="identity_deny",
                borrower_verified=False,
                do_not_contact=False,
                escalated=escalated,
            )
        return StateTransition(
            next_state=RecoveryState.GREETING_VERIFY,
            detected_intent=intent,
            borrower_verified=False,
            do_not_contact=False,
            escalated=escalated,
        )

    # Verified borrower routing across the 7 recovery scenarios
    if intent == "balance_dispute":
        return StateTransition(
            next_state=RecoveryState.BALANCE_DISPUTE,
            detected_intent=intent,
            borrower_verified=True,
            do_not_contact=False,
            escalated=True,
        )
    if intent == "payment_claimed":
        return StateTransition(
            next_state=RecoveryState.PAYMENT_CLAIMED,
            detected_intent=intent,
            borrower_verified=True,
            do_not_contact=False,
            escalated=True,
        )
    if intent == "hardship":
        return StateTransition(
            next_state=RecoveryState.HARDSHIP_SUPPORT,
            detected_intent=intent,
            borrower_verified=True,
            do_not_contact=False,
            escalated=True,
        )
    if intent == "extension_request":
        return StateTransition(
            next_state=RecoveryState.EXTENSION_REQUEST,
            detected_intent=intent,
            borrower_verified=True,
            do_not_contact=False,
            escalated=escalated,
        )
    if intent == "agree_to_pay":
        return StateTransition(
            next_state=RecoveryState.PAYMENT_COMMITMENT,
            detected_intent=intent,
            borrower_verified=True,
            do_not_contact=False,
            escalated=escalated,
        )

    return StateTransition(
        next_state=RecoveryState.ACCOUNT_OVERVIEW,
        detected_intent=intent,
        borrower_verified=True,
        do_not_contact=False,
        escalated=escalated,
    )
