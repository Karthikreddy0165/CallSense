"""SQLite persistence and local audio file repository for CallSense."""

from __future__ import annotations

import csv
import io
import json
import os
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Generator, List, Optional

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
AUDIO_DIR = DATA_DIR / "audio"
DB_PATH = DATA_DIR / "callsense.db"


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def ensure_storage_dirs() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    AUDIO_DIR.mkdir(parents=True, exist_ok=True)


@contextmanager
def get_conn() -> Generator[sqlite3.Connection, None, None]:
    ensure_storage_dirs()
    conn = sqlite3.connect(str(DB_PATH), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_db() -> None:
    ensure_storage_dirs()
    with get_conn() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS audio_files (
                id TEXT PRIMARY KEY,
                filename TEXT NOT NULL,
                original_filename TEXT NOT NULL,
                stored_path TEXT NOT NULL,
                mime_type TEXT,
                file_size_bytes INTEGER NOT NULL,
                sample_rate INTEGER NOT NULL,
                channels INTEGER NOT NULL,
                duration_sec REAL NOT NULL,
                analysis_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS transcriptions (
                id TEXT PRIMARY KEY,
                audio_id TEXT NOT NULL,
                transcript TEXT NOT NULL,
                detected_language TEXT,
                language_probability REAL,
                model TEXT NOT NULL,
                mode TEXT NOT NULL,
                words_json TEXT,
                segments_json TEXT,
                created_at TEXT NOT NULL,
                FOREIGN KEY (audio_id) REFERENCES audio_files(id)
            );

            CREATE TABLE IF NOT EXISTS evaluations (
                id TEXT PRIMARY KEY,
                audio_id TEXT NOT NULL,
                audio_filename TEXT NOT NULL,
                reference_transcript TEXT,
                hypothesis_transcript TEXT,
                objective_metrics_json TEXT NOT NULL,
                subjective_ratings_json TEXT,
                overall_notes TEXT,
                created_at TEXT NOT NULL,
                FOREIGN KEY (audio_id) REFERENCES audio_files(id)
            );

            CREATE TABLE IF NOT EXISTS annotations (
                id TEXT PRIMARY KEY,
                audio_id TEXT NOT NULL,
                audio_filename TEXT NOT NULL,
                start_time REAL NOT NULL,
                end_time REAL NOT NULL,
                category TEXT NOT NULL,
                severity TEXT NOT NULL,
                description TEXT NOT NULL,
                annotator_notes TEXT,
                created_at TEXT NOT NULL,
                FOREIGN KEY (audio_id) REFERENCES audio_files(id)
            );

            CREATE TABLE IF NOT EXISTS comparisons (
                id TEXT PRIMARY KEY,
                audio_a_id TEXT NOT NULL,
                audio_b_id TEXT NOT NULL,
                audio_a_filename TEXT NOT NULL,
                audio_b_filename TEXT NOT NULL,
                objective_a_json TEXT NOT NULL,
                objective_b_json TEXT NOT NULL,
                ratings_a_json TEXT NOT NULL,
                ratings_b_json TEXT NOT NULL,
                winner TEXT NOT NULL,
                rationale TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS conversations (
                id TEXT PRIMARY KEY,
                loan_id TEXT,
                borrower_name TEXT,
                borrower_profile_json TEXT,
                language TEXT NOT NULL,
                state TEXT NOT NULL,
                borrower_verified INTEGER NOT NULL DEFAULT 0,
                do_not_contact INTEGER NOT NULL DEFAULT 0,
                escalated INTEGER NOT NULL DEFAULT 0,
                messages_json TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            """
        )
        # Safe migrations for existing databases
        cols = {
            r["name"]
            for r in conn.execute("PRAGMA table_info(conversations)").fetchall()
        }
        if "loan_id" not in cols:
            conn.execute("ALTER TABLE conversations ADD COLUMN loan_id TEXT")
        if "borrower_name" not in cols:
            conn.execute("ALTER TABLE conversations ADD COLUMN borrower_name TEXT")
        if "borrower_profile_json" not in cols:
            conn.execute(
                "ALTER TABLE conversations ADD COLUMN borrower_profile_json TEXT"
            )


def save_audio_bytes(content: bytes, original_filename: str) -> tuple[str, Path]:
    ensure_storage_dirs()
    audio_id = str(uuid.uuid4())
    ext = Path(original_filename).suffix.lower() or ".wav"
    safe_name = f"{audio_id}{ext}"
    dest = AUDIO_DIR / safe_name
    dest.write_bytes(content)
    return audio_id, dest


def insert_audio_record(
    audio_id: str,
    original_filename: str,
    stored_path: Path,
    mime_type: Optional[str],
    file_size_bytes: int,
    analysis: Dict[str, Any],
) -> Dict[str, Any]:
    created_at = _utc_now()
    record = {
        "id": audio_id,
        "filename": stored_path.name,
        "original_filename": original_filename,
        "stored_path": str(stored_path),
        "mime_type": mime_type or "audio/wav",
        "file_size_bytes": file_size_bytes,
        "sample_rate": int(analysis["metadata"]["sample_rate"]),
        "channels": int(analysis["metadata"]["channels"]),
        "duration_sec": float(analysis["metadata"]["duration_sec"]),
        "analysis": analysis,
        "created_at": created_at,
    }
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO audio_files (
                id, filename, original_filename, stored_path, mime_type,
                file_size_bytes, sample_rate, channels, duration_sec,
                analysis_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                record["id"],
                record["filename"],
                record["original_filename"],
                record["stored_path"],
                record["mime_type"],
                record["file_size_bytes"],
                record["sample_rate"],
                record["channels"],
                record["duration_sec"],
                json.dumps(analysis),
                created_at,
            ),
        )
    return record


def get_audio_record(audio_id: str) -> Optional[Dict[str, Any]]:
    with get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM audio_files WHERE id = ?", (audio_id,)
        ).fetchone()
    if not row:
        return None
    return _row_to_audio(row)


def list_audio_records(limit: int = 50) -> List[Dict[str, Any]]:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM audio_files ORDER BY created_at DESC LIMIT ?", (limit,)
        ).fetchall()
    return [_row_to_audio(r) for r in rows]


def _row_to_audio(row: sqlite3.Row) -> Dict[str, Any]:
    return {
        "id": row["id"],
        "filename": row["filename"],
        "original_filename": row["original_filename"],
        "stored_path": row["stored_path"],
        "mime_type": row["mime_type"],
        "file_size_bytes": row["file_size_bytes"],
        "sample_rate": row["sample_rate"],
        "channels": row["channels"],
        "duration_sec": row["duration_sec"],
        "analysis": json.loads(row["analysis_json"]),
        "audio_url": f"/api/audio/{row['id']}/file",
        "created_at": row["created_at"],
    }


def insert_transcription(
    audio_id: str,
    transcript: str,
    detected_language: Optional[str],
    language_probability: Optional[float],
    model: str,
    mode: str,
    words: Optional[List[Dict[str, Any]]] = None,
    segments: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    tid = str(uuid.uuid4())
    created_at = _utc_now()
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO transcriptions (
                id, audio_id, transcript, detected_language,
                language_probability, model, mode, words_json,
                segments_json, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                tid,
                audio_id,
                transcript,
                detected_language,
                language_probability,
                model,
                mode,
                json.dumps(words) if words is not None else None,
                json.dumps(segments) if segments is not None else None,
                created_at,
            ),
        )
    return {
        "id": tid,
        "audio_id": audio_id,
        "transcript": transcript,
        "detected_language": detected_language,
        "language_probability": language_probability,
        "model": model,
        "mode": mode,
        "words": words,
        "segments": segments,
        "created_at": created_at,
    }


def insert_evaluation(
    audio_id: str,
    audio_filename: str,
    reference_transcript: Optional[str],
    hypothesis_transcript: Optional[str],
    objective_metrics: Dict[str, Any],
    subjective_ratings: Optional[Dict[str, Any]],
    overall_notes: Optional[str],
) -> Dict[str, Any]:
    eid = str(uuid.uuid4())
    created_at = _utc_now()
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO evaluations (
                id, audio_id, audio_filename, reference_transcript,
                hypothesis_transcript, objective_metrics_json,
                subjective_ratings_json, overall_notes, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                eid,
                audio_id,
                audio_filename,
                reference_transcript,
                hypothesis_transcript,
                json.dumps(objective_metrics),
                json.dumps(subjective_ratings) if subjective_ratings is not None else None,
                overall_notes,
                created_at,
            ),
        )
    return {
        "id": eid,
        "audio_id": audio_id,
        "audio_filename": audio_filename,
        "audio_url": f"/api/audio/{audio_id}/file",
        "reference_transcript": reference_transcript,
        "hypothesis_transcript": hypothesis_transcript,
        "objective_metrics": objective_metrics,
        "subjective_ratings": subjective_ratings,
        "overall_notes": overall_notes,
        "created_at": created_at,
    }


def list_evaluations(limit: int = 100) -> List[Dict[str, Any]]:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM evaluations ORDER BY created_at DESC LIMIT ?", (limit,)
        ).fetchall()
    result = []
    for row in rows:
        result.append(
            {
                "id": row["id"],
                "audio_id": row["audio_id"],
                "audio_filename": row["audio_filename"],
                "audio_url": f"/api/audio/{row['audio_id']}/file",
                "reference_transcript": row["reference_transcript"],
                "hypothesis_transcript": row["hypothesis_transcript"],
                "objective_metrics": json.loads(row["objective_metrics_json"]),
                "subjective_ratings": (
                    json.loads(row["subjective_ratings_json"])
                    if row["subjective_ratings_json"]
                    else None
                ),
                "overall_notes": row["overall_notes"],
                "created_at": row["created_at"],
            }
        )
    return result


def insert_annotation(
    audio_id: str,
    audio_filename: str,
    start_time: float,
    end_time: float,
    category: str,
    severity: str,
    description: str,
    annotator_notes: Optional[str] = None,
) -> Dict[str, Any]:
    aid = str(uuid.uuid4())
    created_at = _utc_now()
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO annotations (
                id, audio_id, audio_filename, start_time, end_time,
                category, severity, description, annotator_notes, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                aid,
                audio_id,
                audio_filename,
                start_time,
                end_time,
                category,
                severity,
                description,
                annotator_notes,
                created_at,
            ),
        )
    return {
        "id": aid,
        "audio_id": audio_id,
        "audio_filename": audio_filename,
        "start_time": start_time,
        "end_time": end_time,
        "category": category,
        "severity": severity,
        "description": description,
        "annotator_notes": annotator_notes,
        "created_at": created_at,
    }


def list_annotations(audio_id: Optional[str] = None, limit: int = 200) -> List[Dict[str, Any]]:
    with get_conn() as conn:
        if audio_id:
            rows = conn.execute(
                "SELECT * FROM annotations WHERE audio_id = ? ORDER BY start_time ASC, created_at DESC LIMIT ?",
                (audio_id, limit),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM annotations ORDER BY created_at DESC LIMIT ?", (limit,)
            ).fetchall()
    return [dict(r) for r in rows]


def delete_annotation(annotation_id: str) -> bool:
    with get_conn() as conn:
        cur = conn.execute("DELETE FROM annotations WHERE id = ?", (annotation_id,))
    return cur.rowcount > 0


def insert_comparison(payload: Dict[str, Any]) -> Dict[str, Any]:
    cid = str(uuid.uuid4())
    created_at = _utc_now()
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO comparisons (
                id, audio_a_id, audio_b_id, audio_a_filename, audio_b_filename,
                objective_a_json, objective_b_json, ratings_a_json, ratings_b_json,
                winner, rationale, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                cid,
                payload["audio_a_id"],
                payload["audio_b_id"],
                payload["audio_a_filename"],
                payload["audio_b_filename"],
                json.dumps(payload["objective_a"]),
                json.dumps(payload["objective_b"]),
                json.dumps(payload["ratings_a"]),
                json.dumps(payload["ratings_b"]),
                payload["winner"],
                payload["rationale"],
                created_at,
            ),
        )
    return {**payload, "id": cid, "created_at": created_at}


def list_comparisons(limit: int = 100) -> List[Dict[str, Any]]:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM comparisons ORDER BY created_at DESC LIMIT ?", (limit,)
        ).fetchall()
    return [
        {
            "id": r["id"],
            "audio_a_id": r["audio_a_id"],
            "audio_b_id": r["audio_b_id"],
            "audio_a_filename": r["audio_a_filename"],
            "audio_b_filename": r["audio_b_filename"],
            "objective_a": json.loads(r["objective_a_json"]),
            "objective_b": json.loads(r["objective_b_json"]),
            "ratings_a": json.loads(r["ratings_a_json"]),
            "ratings_b": json.loads(r["ratings_b_json"]),
            "winner": r["winner"],
            "rationale": r["rationale"],
            "created_at": r["created_at"],
        }
        for r in rows
    ]


def get_conversation(conversation_id: str) -> Optional[Dict[str, Any]]:
    with get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM conversations WHERE id = ?", (conversation_id,)
        ).fetchone()
    if not row:
        return None
    return _row_to_conversation(row)


def save_conversation(conv: Dict[str, Any]) -> Dict[str, Any]:
    now = _utc_now()
    created_at = conv.get("created_at") or now
    profile = conv.get("borrower_profile")
    with get_conn() as conn:
        conn.execute(
            """
            INSERT INTO conversations (
                id, loan_id, borrower_name, borrower_profile_json,
                language, state, borrower_verified, do_not_contact,
                escalated, messages_json, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                loan_id = excluded.loan_id,
                borrower_name = excluded.borrower_name,
                borrower_profile_json = excluded.borrower_profile_json,
                language = excluded.language,
                state = excluded.state,
                borrower_verified = excluded.borrower_verified,
                do_not_contact = excluded.do_not_contact,
                escalated = excluded.escalated,
                messages_json = excluded.messages_json,
                updated_at = excluded.updated_at
            """,
            (
                conv["id"],
                conv.get("loan_id"),
                conv.get("borrower_name"),
                json.dumps(profile) if profile else None,
                conv["language"],
                conv["state"],
                1 if conv["borrower_verified"] else 0,
                1 if conv["do_not_contact"] else 0,
                1 if conv["escalated"] else 0,
                json.dumps(conv["messages"]),
                created_at,
                now,
            ),
        )
    return {**conv, "created_at": created_at, "updated_at": now}


def attach_audio_to_last_assistant_turn(conversation_id: str, audio_url: str) -> None:
    conv = get_conversation(conversation_id)
    if not conv or not conv.get("messages"):
        return
    msgs = conv["messages"]
    for idx in range(len(msgs) - 1, -1, -1):
        if msgs[idx].get("role") == "assistant":
            msgs[idx]["audioUrl"] = audio_url
            save_conversation(conv)
            return


def list_conversations(limit: int = 50) -> List[Dict[str, Any]]:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM conversations ORDER BY updated_at DESC LIMIT ?", (limit,)
        ).fetchall()
    return [_row_to_conversation(r) for r in rows]


def _row_to_conversation(row: sqlite3.Row) -> Dict[str, Any]:
    keys = row.keys()
    profile_raw = row["borrower_profile_json"] if "borrower_profile_json" in keys else None
    return {
        "id": row["id"],
        "loan_id": row["loan_id"] if "loan_id" in keys else None,
        "borrower_name": row["borrower_name"] if "borrower_name" in keys else None,
        "borrower_profile": json.loads(profile_raw) if profile_raw else None,
        "language": row["language"],
        "state": row["state"],
        "borrower_verified": bool(row["borrower_verified"]),
        "do_not_contact": bool(row["do_not_contact"]),
        "escalated": bool(row["escalated"]),
        "messages": json.loads(row["messages_json"]),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def export_evaluations_csv() -> str:
    evaluations = list_evaluations(limit=1000)
    annotations = list_annotations(limit=5000)
    ann_counts: Dict[str, int] = {}
    for ann in annotations:
        aid = ann["audio_id"]
        ann_counts[aid] = ann_counts.get(aid, 0) + 1

    output = io.StringIO()
    fieldnames = [
        "evaluation_id",
        "created_at",
        "audio_id",
        "audio_filename",
        "duration_sec",
        "sample_rate_hz",
        "channels",
        "rms_energy",
        "rms_db",
        "peak_amplitude",
        "clipping_percentage",
        "is_clipped",
        "silence_percentage",
        "snr_db",
        "wer",
        "cer",
        "naturalness_rating",
        "intelligibility_rating",
        "pronunciation_rating",
        "overall_quality_rating",
        "annotation_count",
        "reference_transcript",
        "hypothesis_transcript",
        "overall_notes",
    ]
    writer = csv.DictWriter(output, fieldnames=fieldnames)
    writer.writeheader()
    for ev in evaluations:
        obj = ev.get("objective_metrics") or {}
        subj = ev.get("subjective_ratings") or {}
        writer.writerow(
            {
                "evaluation_id": ev["id"],
                "created_at": ev["created_at"],
                "audio_id": ev["audio_id"],
                "audio_filename": ev["audio_filename"],
                "duration_sec": obj.get("duration_sec"),
                "sample_rate_hz": obj.get("sample_rate"),
                "channels": obj.get("channels"),
                "rms_energy": obj.get("rms_energy"),
                "rms_db": obj.get("rms_db"),
                "peak_amplitude": obj.get("peak_amplitude"),
                "clipping_percentage": obj.get("clipping_percentage"),
                "is_clipped": obj.get("is_clipped"),
                "silence_percentage": obj.get("silence_percentage"),
                "snr_db": obj.get("snr_db"),
                "wer": obj.get("wer"),
                "cer": obj.get("cer"),
                "naturalness_rating": subj.get("naturalness"),
                "intelligibility_rating": subj.get("intelligibility"),
                "pronunciation_rating": subj.get("pronunciation"),
                "overall_quality_rating": subj.get("overall_quality"),
                "annotation_count": ann_counts.get(ev["audio_id"], 0),
                "reference_transcript": ev.get("reference_transcript") or "",
                "hypothesis_transcript": ev.get("hypothesis_transcript") or "",
                "overall_notes": ev.get("overall_notes") or "",
            }
        )
    return output.getvalue()


def get_overview_stats() -> Dict[str, Any]:
    audios = list_audio_records(limit=500)
    evaluations = list_evaluations(limit=500)
    annotations = list_annotations(limit=1000)
    comparisons = list_comparisons(limit=500)

    overall_scores = [
        ev["subjective_ratings"]["overall_quality"]
        for ev in evaluations
        if ev.get("subjective_ratings")
        and ev["subjective_ratings"].get("overall_quality") is not None
    ]
    avg_human_rating: Optional[float] = (
        round(sum(overall_scores) / len(overall_scores), 2)
        if overall_scores
        else None
    )

    detected_issues_count = 0
    for au in audios:
        issues = au.get("analysis", {}).get("detected_issues") or []
        detected_issues_count += len(issues)

    category_counts: Dict[str, int] = {}
    for ann in annotations:
        cat = ann["category"]
        category_counts[cat] = category_counts.get(cat, 0) + 1

    error_distribution = [
        {"category": k, "count": v}
        for k, v in sorted(category_counts.items(), key=lambda x: (-x[1], x[0]))
    ]

    return {
        "total_recordings": len(audios),
        "total_evaluations": len(evaluations),
        "total_annotations": len(annotations),
        "total_comparisons": len(comparisons),
        "avg_human_quality_rating": avg_human_rating,
        "detected_audio_issues": detected_issues_count,
        "error_category_distribution": error_distribution,
        "recent_evaluations": evaluations[:6],
        "recent_recordings": [
            {
                "id": a["id"],
                "original_filename": a["original_filename"],
                "duration_sec": a["duration_sec"],
                "sample_rate": a["sample_rate"],
                "channels": a["channels"],
                "file_size_bytes": a["file_size_bytes"],
                "issues_count": len(a["analysis"].get("detected_issues") or []),
                "created_at": a["created_at"],
            }
            for a in audios[:6]
        ],
    }
