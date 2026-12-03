"""Read-only connector to Desktop/loan_ledger_new MongoDB (with backup JSON & mock fallback)."""

from __future__ import annotations

import json
import os
import time
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Dict, List, Optional

from dotenv import dotenv_values

from agent.state_machine import SIMULATED_BORROWER

LOAN_LEDGER_DIR = Path("/Users/karthikreddy/Desktop/loan_ledger_new")
LOAN_LEDGER_BACKUP_JSON = Path("/Users/karthikreddy/Desktop/loan_ledger_backup/loans.json")

_CACHE_TTL_SEC = 60.0
_cached_loans: Optional[List[Dict[str, Any]]] = None
_cached_source: str = "mock"
_cached_at: float = 0.0


def _format_inr(amount: float) -> str:
    val = round(float(amount))
    # Indian comma grouping (e.g. 50,000 / 1,25,000)
    s = str(abs(val))
    if len(s) > 3:
        last3 = s[-3:]
        rest = s[:-3]
        parts = []
        while len(rest) > 2:
            parts.append(rest[-2:])
            rest = rest[:-2]
        if rest:
            parts.append(rest)
        formatted = ",".join(reversed(parts)) + "," + last3
    else:
        formatted = s
    prefix = "-₹" if val < 0 else "₹"
    return f"{prefix}{formatted}"


def _format_date(dt: Any) -> str:
    if not dt:
        return "Not scheduled"
    if isinstance(dt, str):
        try:
            dt = datetime.fromisoformat(dt.replace("Z", "+00:00"))
        except Exception:
            return dt[:10]
    if isinstance(dt, datetime):
        return dt.strftime("%d %B %Y").lstrip("0")
    return str(dt)


def _compute_due_date(loan: Dict[str, Any]) -> Any:
    if loan.get("expectedReturnDate"):
        return loan["expectedReturnDate"]
    ltype = (loan.get("loanType") or "").upper()
    if ltype == "MONTHLY" and loan.get("interestDueDate"):
        return loan["interestDueDate"]
    if ltype == "ADJUSTMENT" and loan.get("adjustmentReturnDate"):
        return loan["adjustmentReturnDate"]
    loan_date = loan.get("loanDate")
    inst = loan.get("installmentCount")
    if isinstance(loan_date, datetime) and inst:
        if ltype == "DAILY":
            return loan_date + timedelta(days=int(inst))
        if ltype == "WEEKLY":
            return loan_date + timedelta(weeks=int(inst))
    return None


def _get_mongodb_uri() -> Optional[str]:
    uri = os.getenv("LOAN_LEDGER_MONGODB_URI", "").strip()
    if uri:
        return uri
    env_path = LOAN_LEDGER_DIR / ".env"
    if env_path.exists():
        vals = dotenv_values(env_path)
        u = (vals.get("MONGODB_URI") or "").strip()
        if u:
            return u
    return None


def _load_from_mongodb() -> List[Dict[str, Any]]:
    from pymongo import MongoClient

    uri = _get_mongodb_uri()
    if not uri:
        raise RuntimeError("MONGODB_URI not found for loan_ledger_new.")

    client = MongoClient(uri, serverSelectionTimeoutMS=6000)
    db = client["loan_ledger"]

    # Aggregate payments by loanId
    paid_by_loan: Dict[str, float] = {}
    for p in db["Payment"].find({}, {"loanId": 1, "amount": 1}):
        lid = str(p.get("loanId"))
        paid_by_loan[lid] = paid_by_loan.get(lid, 0.0) + float(p.get("amount") or 0.0)

    # Latest recovery note per loanId
    notes_by_loan: Dict[str, Dict[str, Any]] = {}
    for rn in db["RecoveryNote"].find({}).sort("contactDate", -1):
        lid = str(rn.get("loanId"))
        if lid not in notes_by_loan:
            notes_by_loan[lid] = {
                "status": rn.get("status"),
                "note": rn.get("note"),
                "contact_date": _format_date(rn.get("contactDate")),
            }

    loans: List[Dict[str, Any]] = []
    cursor = db["Loan"].find({}).sort([("status", 1), ("loanDate", -1)])
    for doc in cursor:
        lid = str(doc["_id"])
        borrower = (doc.get("borrower") or "Unknown").strip()
        ltype = (doc.get("loanType") or "UNKNOWN").upper()
        status = (doc.get("status") or "OPEN").upper()
        loan_given = float(doc.get("loanGiven") or 0.0)
        paid = paid_by_loan.get(lid, 0.0)

        if status == "CLOSED":
            outstanding = 0.0
        elif ltype == "MONTHLY":
            outstanding = loan_given
        elif ltype == "ADJUSTMENT" and doc.get("adjustmentReturnAmount") is not None:
            outstanding = max(0.0, float(doc["adjustmentReturnAmount"]) - paid)
        else:
            outstanding = max(0.0, loan_given - paid)

        due_dt = _compute_due_date(doc)
        loans.append(
            {
                "id": lid,
                "account_id": f"LL-{lid[-6:].upper()}",
                "name": borrower,
                "loan_type": ltype,
                "status": status,
                "loan_amount_num": loan_given,
                "paid_amount_num": paid,
                "outstanding_balance_num": outstanding,
                "loan_amount": _format_inr(loan_given),
                "paid_amount": _format_inr(paid),
                "outstanding_balance": _format_inr(outstanding),
                "next_repayment_due": _format_date(due_dt),
                "installment_count": doc.get("installmentCount"),
                "amount_per_installment": doc.get("amountPerInstallment"),
                "note": doc.get("note") or "",
                "last_recovery_note": notes_by_loan.get(lid),
                "source": "loan_ledger_mongodb",
            }
        )
    client.close()
    return loans


def _load_from_backup_json() -> List[Dict[str, Any]]:
    if not LOAN_LEDGER_BACKUP_JSON.exists():
        return []
    raw = json.loads(LOAN_LEDGER_BACKUP_JSON.read_text(encoding="utf-8"))
    items = raw.get("loans") or []
    loans: List[Dict[str, Any]] = []
    for doc in items:
        lid = str(doc.get("id"))
        loan_given = float(doc.get("loan_given") or 0.0)
        paid = float(doc.get("received_total") or 0.0)
        status = (doc.get("status") or "open").upper()
        outstanding = 0.0 if status == "CLOSED" else max(0.0, loan_given - paid)
        loans.append(
            {
                "id": lid,
                "account_id": f"LL-{lid.zfill(4)}",
                "name": doc.get("borrower") or "Unknown",
                "loan_type": (doc.get("loan_type") or "UNKNOWN").upper(),
                "status": status,
                "loan_amount_num": loan_given,
                "paid_amount_num": paid,
                "outstanding_balance_num": outstanding,
                "loan_amount": _format_inr(loan_given),
                "paid_amount": _format_inr(paid),
                "outstanding_balance": _format_inr(outstanding),
                "next_repayment_due": _format_date(doc.get("expected_return_date")),
                "installment_count": doc.get("installment_count"),
                "amount_per_installment": doc.get("amount_per_installment"),
                "note": doc.get("note") or "",
                "last_recovery_note": None,
                "source": "loan_ledger_backup_json",
            }
        )
    return loans


def get_ledger_loans(
    status_filter: Optional[str] = "OPEN", refresh: bool = False
) -> Dict[str, Any]:
    global _cached_loans, _cached_source, _cached_at

    now = time.monotonic()
    if refresh or _cached_loans is None or (now - _cached_at) > _CACHE_TTL_SEC:
        try:
            _cached_loans = _load_from_mongodb()
            _cached_source = "loan_ledger_new (MongoDB)"
        except Exception:
            backup = _load_from_backup_json()
            if backup:
                _cached_loans = backup
                _cached_source = "loan_ledger_backup (JSON)"
            else:
                _cached_loans = [
                    {
                        "id": "mock-ramesh",
                        "account_id": SIMULATED_BORROWER["account_id"],
                        "name": SIMULATED_BORROWER["name"],
                        "loan_type": "STANDARD",
                        "status": "OPEN",
                        "loan_amount_num": 50000.0,
                        "paid_amount_num": 38000.0,
                        "outstanding_balance_num": 12000.0,
                        "loan_amount": SIMULATED_BORROWER["loan_amount"],
                        "paid_amount": "₹38,000",
                        "outstanding_balance": SIMULATED_BORROWER["outstanding_balance"],
                        "next_repayment_due": SIMULATED_BORROWER["next_repayment_due"],
                        "note": "Simulated default borrower",
                        "last_recovery_note": None,
                        "source": "mock",
                    }
                ]
                _cached_source = "mock_fallback"
        _cached_at = now

    loans = _cached_loans or []
    if status_filter and status_filter.upper() != "ALL":
        target = status_filter.upper()
        filtered = [l for l in loans if l["status"] == target]
    else:
        filtered = loans

    return {
        "source": _cached_source,
        "total_count": len(loans),
        "open_count": sum(1 for l in loans if l["status"] == "OPEN"),
        "loans": filtered,
    }


def get_borrower_by_loan_id(loan_id: Optional[str]) -> Dict[str, Any]:
    if not loan_id or loan_id == "mock-ramesh":
        return {
            "id": "mock-ramesh",
            "account_id": SIMULATED_BORROWER["account_id"],
            "name": SIMULATED_BORROWER["name"],
            "loan_type": "STANDARD",
            "status": "OPEN",
            "loan_amount": SIMULATED_BORROWER["loan_amount"],
            "paid_amount": "₹38,000",
            "outstanding_balance": SIMULATED_BORROWER["outstanding_balance"],
            "next_repayment_due": SIMULATED_BORROWER["next_repayment_due"],
            "source": "mock",
        }
    data = get_ledger_loans(status_filter="ALL")
    for loan in data["loans"]:
        if loan["id"] == loan_id:
            return loan
    return get_borrower_by_loan_id(None)
