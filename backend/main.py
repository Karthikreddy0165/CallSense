"""FastAPI entry point for CallSense."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any, Dict, List, Optional

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field

load_dotenv(Path(__file__).resolve().parent / ".env")

from agent.conversation import get_llm_status, process_agent_turn  # noqa: E402
from agent.ledger import get_ledger_loans  # noqa: E402
from agent.state_machine import SIMULATED_BORROWER  # noqa: E402
from audio.analyzer import analyze_audio_file  # noqa: E402
from audio.denoise import denoise_audio_file  # noqa: E402
from evaluation.annotations import (  # noqa: E402
    ANNOTATION_CATEGORIES,
    ANNOTATION_SEVERITIES,
    validate_annotation_fields,
)
from evaluation.scoring import (  # noqa: E402
    compute_wer_cer,
    validate_subjective_ratings,
)
from speech.asr import (  # noqa: E402
    ExternalServiceAPIError,
    ExternalServiceUnavailableError,
    is_sarvam_configured,
    transcribe_audio_file,
)
from speech.tts import synthesize_speech  # noqa: E402
from storage.repository import (  # noqa: E402
    attach_audio_to_last_assistant_turn,
    delete_annotation,
    export_evaluations_csv,
    get_audio_record,
    get_conversation,
    get_overview_stats,
    init_db,
    insert_annotation,
    insert_audio_record,
    insert_comparison,
    insert_evaluation,
    insert_transcription,
    list_annotations,
    list_audio_records,
    list_comparisons,
    list_conversations,
    list_evaluations,
    save_audio_bytes,
)

init_db()

app = FastAPI(
    title="CallSense API",
    description="Multilingual Voice AI & Speech Quality Evaluation Platform",
    version="1.0.0",
)

cors_origins = [
    origin.strip()
    for origin in os.getenv("CORS_ORIGINS", "http://localhost:3000").split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins or ["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class GenerateSpeechRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=2500)
    language_code: str = Field(default="en-IN")
    speaker: Optional[str] = None
    model: str = Field(default="bulbul:v3")
    pace: float = Field(default=1.0, ge=0.5, le=2.0)
    speech_sample_rate: int = Field(default=22050)
    analyze_generated: bool = Field(default=True)
    conversation_id: Optional[str] = None


class AgentMessageRequest(BaseModel):
    conversation_id: Optional[str] = None
    message: str = Field(default="")
    language: str = Field(default="en-IN")
    action: str = Field(default="message")
    assume_verified: bool = Field(default=False)
    loan_id: Optional[str] = None
    user_audio_url: Optional[str] = None


class SubjectiveRatingsInput(BaseModel):
    naturalness: Optional[int] = Field(default=None, ge=1, le=5)
    intelligibility: Optional[int] = Field(default=None, ge=1, le=5)
    pronunciation: Optional[int] = Field(default=None, ge=1, le=5)
    overall_quality: Optional[int] = Field(default=None, ge=1, le=5)


class CreateEvaluationRequest(BaseModel):
    audio_id: str
    reference_transcript: Optional[str] = None
    hypothesis_transcript: Optional[str] = None
    subjective_ratings: Optional[SubjectiveRatingsInput] = None
    overall_notes: Optional[str] = None


class CreateAnnotationRequest(BaseModel):
    audio_id: str
    start_time: float = Field(..., ge=0.0)
    end_time: float = Field(..., ge=0.0)
    category: str
    severity: str = Field(default="medium")
    description: str = Field(..., min_length=1)
    annotator_notes: Optional[str] = None


class ComparisonRatingsInput(BaseModel):
    naturalness: int = Field(..., ge=1, le=5)
    intelligibility: int = Field(..., ge=1, le=5)


class CreateComparisonRequest(BaseModel):
    audio_a_id: str
    audio_b_id: str
    ratings_a: ComparisonRatingsInput
    ratings_b: ComparisonRatingsInput
    winner: str = Field(..., pattern="^(A|B|tie)$")
    rationale: str = Field(..., min_length=1)


@app.get("/health")
def health_check() -> Dict[str, Any]:
    sarvam_ok = is_sarvam_configured()
    llm_status = get_llm_status()
    return {
        "status": "ok",
        "service": "callsense-backend",
        "external_services": {
            "sarvam_asr": {"configured": sarvam_ok, "model": "saaras:v4"},
            "sarvam_tts": {"configured": sarvam_ok, "model": "bulbul:v3"},
            "llm": llm_status,
        },
    }


@app.get("/api/overview")
def overview_endpoint() -> Dict[str, Any]:
    return {
        **get_overview_stats(),
        "taxonomy": {
            "categories": ANNOTATION_CATEGORIES,
            "severities": ANNOTATION_SEVERITIES,
        },
        "borrower_profile": SIMULATED_BORROWER,
    }


@app.get("/api/audio")
def list_audio_endpoint(limit: int = Query(default=50, ge=1, le=200)) -> Dict[str, Any]:
    return {"recordings": list_audio_records(limit=limit)}


@app.get("/api/audio/{audio_id}")
def get_audio_endpoint(audio_id: str) -> Dict[str, Any]:
    rec = get_audio_record(audio_id)
    if not rec:
        raise HTTPException(status_code=404, detail="Audio recording not found.")
    return rec


@app.get("/api/audio/{audio_id}/file")
def stream_audio_file(audio_id: str) -> FileResponse:
    rec = get_audio_record(audio_id)
    if not rec:
        raise HTTPException(status_code=404, detail="Audio recording not found.")
    path = Path(rec["stored_path"])
    if not path.exists():
        raise HTTPException(status_code=404, detail="Stored audio file missing on disk.")
    return FileResponse(
        path=str(path),
        media_type=rec.get("mime_type") or "audio/wav",
        filename=rec["original_filename"],
    )


@app.post("/api/audio/analyze")
async def analyze_audio_endpoint(file: UploadFile = File(...)) -> Dict[str, Any]:
    raw_bytes = await file.read()
    if not raw_bytes:
        raise HTTPException(status_code=400, detail="Uploaded audio file is empty.")

    orig_name = file.filename or "recording.wav"
    audio_id, stored_path = save_audio_bytes(raw_bytes, orig_name)
    try:
        analysis = analyze_audio_file(stored_path, file_size_bytes=len(raw_bytes))
    except ValueError as exc:
        stored_path.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    record = insert_audio_record(
        audio_id=audio_id,
        original_filename=orig_name,
        stored_path=stored_path,
        mime_type=file.content_type,
        file_size_bytes=len(raw_bytes),
        analysis=analysis,
    )
    return {
        "audio_id": record["id"],
        "original_filename": record["original_filename"],
        "audio_url": f"/api/audio/{record['id']}/file",
        "created_at": record["created_at"],
        **analysis,
    }


@app.post("/api/audio/{audio_id}/denoise")
def denoise_audio_endpoint(audio_id: str) -> Dict[str, Any]:
    rec = get_audio_record(audio_id)
    if not rec:
        raise HTTPException(status_code=404, detail="Audio recording not found.")
    path = Path(rec["stored_path"])
    if not path.exists():
        raise HTTPException(status_code=404, detail="Stored audio file missing on disk.")
    try:
        return denoise_audio_file(path, rec["original_filename"])
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/audio/transcribe")
async def transcribe_audio_endpoint(
    file: Optional[UploadFile] = File(default=None),
    audio_id: Optional[str] = Form(default=None),
    language_code: Optional[str] = Form(default="unknown"),
    mode: str = Form(default="transcribe"),
    model: str = Form(default="saaras:v4"),
) -> Dict[str, Any]:
    target_path: Optional[Path] = None
    resolved_audio_id: Optional[str] = None
    resolved_duration: Optional[float] = None

    if file is not None:
        raw_bytes = await file.read()
        if not raw_bytes:
            raise HTTPException(status_code=400, detail="Uploaded audio file is empty.")
        orig_name = file.filename or "speech.wav"
        resolved_audio_id, target_path = save_audio_bytes(raw_bytes, orig_name)
        try:
            analysis = analyze_audio_file(target_path, file_size_bytes=len(raw_bytes))
            resolved_duration = float(analysis["metadata"]["duration_sec"])
            insert_audio_record(
                audio_id=resolved_audio_id,
                original_filename=orig_name,
                stored_path=target_path,
                mime_type=file.content_type,
                file_size_bytes=len(raw_bytes),
                analysis=analysis,
            )
        except ValueError as exc:
            target_path.unlink(missing_ok=True)
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    elif audio_id:
        rec = get_audio_record(audio_id)
        if not rec:
            raise HTTPException(status_code=404, detail="Audio recording not found.")
        resolved_audio_id = rec["id"]
        resolved_duration = float(rec["duration_sec"])
        target_path = Path(rec["stored_path"])
        if not target_path.exists():
            raise HTTPException(status_code=404, detail="Stored audio file missing.")
    else:
        raise HTTPException(
            status_code=400,
            detail="Provide either an uploaded audio 'file' or an existing 'audio_id'.",
        )

    try:
        stt = transcribe_audio_file(
            file_path=target_path,
            language_code=language_code,
            mode=mode,
            model=model,
            duration_sec=resolved_duration,
        )
    except ExternalServiceUnavailableError as exc:
        raise HTTPException(
            status_code=503,
            detail={"message": exc.message, "service": exc.service, "configured": False},
        ) from exc
    except ExternalServiceAPIError as exc:
        raise HTTPException(
            status_code=502 if exc.status_code >= 500 else 400,
            detail={"message": exc.message, "service": exc.service},
        ) from exc

    saved = insert_transcription(
        audio_id=resolved_audio_id,
        transcript=stt["transcript"],
        detected_language=stt.get("detected_language"),
        language_probability=stt.get("language_probability"),
        model=stt["model"],
        mode=stt["mode"],
        words=stt.get("words"),
        segments=stt.get("segments"),
    )
    return {
        **saved,
        "request_id": stt.get("request_id"),
        "audio_url": f"/api/audio/{resolved_audio_id}/file",
    }


@app.post("/api/audio/generate")
def generate_audio_endpoint(req: GenerateSpeechRequest) -> Dict[str, Any]:
    try:
        tts = synthesize_speech(
            text=req.text,
            language_code=req.language_code,
            speaker=req.speaker,
            model=req.model,
            pace=req.pace,
            speech_sample_rate=req.speech_sample_rate,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except ExternalServiceUnavailableError as exc:
        raise HTTPException(
            status_code=503,
            detail={"message": exc.message, "service": exc.service, "configured": False},
        ) from exc
    except ExternalServiceAPIError as exc:
        raise HTTPException(
            status_code=502 if exc.status_code >= 500 else 400,
            detail={"message": exc.message, "service": exc.service},
        ) from exc

    stored_path: Path = tts.pop("stored_path")
    analysis = analyze_audio_file(stored_path, file_size_bytes=tts["file_size_bytes"])
    insert_audio_record(
        audio_id=tts["audio_id"],
        original_filename=stored_path.name,
        stored_path=stored_path,
        mime_type="audio/wav",
        file_size_bytes=tts["file_size_bytes"],
        analysis=analysis,
    )
    if req.conversation_id:
        attach_audio_to_last_assistant_turn(req.conversation_id, tts["audio_url"])
    return {
        **tts,
        "duration_sec": analysis["metadata"]["duration_sec"],
        "analysis": analysis if req.analyze_generated else None,
    }


@app.get("/api/ledger/loans")
def list_ledger_loans_endpoint(
    status: str = Query(default="OPEN"),
    refresh: bool = Query(default=False),
) -> Dict[str, Any]:
    return get_ledger_loans(status_filter=status, refresh=refresh)


@app.post("/api/agent/message")
def agent_message_endpoint(req: AgentMessageRequest) -> Dict[str, Any]:
    if req.action != "start" and not req.message.strip():
        raise HTTPException(
            status_code=400,
            detail="Message cannot be empty unless action='start'.",
        )
    return process_agent_turn(
        conversation_id=req.conversation_id,
        user_message=req.message,
        language=req.language,
        action=req.action,
        assume_verified=req.assume_verified,
        loan_id=req.loan_id,
        user_audio_url=req.user_audio_url,
    )


@app.get("/api/conversations")
def list_conversations_endpoint(limit: int = Query(default=25, ge=1, le=100)) -> Dict[str, Any]:
    return {"conversations": list_conversations(limit=limit)}


@app.get("/api/conversations/{conversation_id}")
def get_conversation_endpoint(conversation_id: str) -> Dict[str, Any]:
    conv = get_conversation(conversation_id)
    if not conv:
        raise HTTPException(status_code=404, detail="Conversation not found.")
    return conv


@app.post("/api/evaluations")
def create_evaluation_endpoint(req: CreateEvaluationRequest) -> Dict[str, Any]:
    audio_rec = get_audio_record(req.audio_id)
    if not audio_rec:
        raise HTTPException(status_code=404, detail="Audio recording not found.")

    objective_metrics = dict(audio_rec["analysis"]["objective_metrics"])
    wer_cer = compute_wer_cer(req.reference_transcript, req.hypothesis_transcript)
    if wer_cer:
        objective_metrics.update(wer_cer)
    else:
        objective_metrics["wer"] = None
        objective_metrics["cer"] = None

    try:
        subj = validate_subjective_ratings(
            req.subjective_ratings.model_dump() if req.subjective_ratings else None
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    saved = insert_evaluation(
        audio_id=audio_rec["id"],
        audio_filename=audio_rec["original_filename"],
        reference_transcript=req.reference_transcript,
        hypothesis_transcript=req.hypothesis_transcript,
        objective_metrics=objective_metrics,
        subjective_ratings=subj,
        overall_notes=req.overall_notes,
    )
    return saved


@app.get("/api/evaluations")
def list_evaluations_endpoint(limit: int = Query(default=100, ge=1, le=500)) -> Dict[str, Any]:
    return {"evaluations": list_evaluations(limit=limit)}


@app.get("/api/evaluations/export")
def export_evaluations_endpoint() -> Response:
    csv_text = export_evaluations_csv()
    return Response(
        content=csv_text,
        media_type="text/csv",
        headers={"Content-Disposition": 'attachment; filename="callsense_evaluations.csv"'},
    )


@app.post("/api/annotations")
def create_annotation_endpoint(req: CreateAnnotationRequest) -> Dict[str, Any]:
    audio_rec = get_audio_record(req.audio_id)
    if not audio_rec:
        raise HTTPException(status_code=404, detail="Audio recording not found.")

    try:
        s_t, e_t, cat, sev, desc = validate_annotation_fields(
            req.start_time,
            req.end_time,
            req.category,
            req.severity,
            req.description,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return insert_annotation(
        audio_id=audio_rec["id"],
        audio_filename=audio_rec["original_filename"],
        start_time=s_t,
        end_time=e_t,
        category=cat,
        severity=sev,
        description=desc,
        annotator_notes=req.annotator_notes,
    )


@app.get("/api/annotations")
def list_annotations_endpoint(
    audio_id: Optional[str] = Query(default=None),
    limit: int = Query(default=200, ge=1, le=1000),
) -> Dict[str, Any]:
    return {
        "annotations": list_annotations(audio_id=audio_id, limit=limit),
        "categories": ANNOTATION_CATEGORIES,
        "severities": ANNOTATION_SEVERITIES,
    }


@app.delete("/api/annotations/{annotation_id}")
def delete_annotation_endpoint(annotation_id: str) -> Dict[str, Any]:
    deleted = delete_annotation(annotation_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Annotation not found.")
    return {"deleted": True, "id": annotation_id}


@app.post("/api/comparisons")
def create_comparison_endpoint(req: CreateComparisonRequest) -> Dict[str, Any]:
    rec_a = get_audio_record(req.audio_a_id)
    rec_b = get_audio_record(req.audio_b_id)
    if not rec_a or not rec_b:
        raise HTTPException(status_code=404, detail="Both audio_a_id and audio_b_id must exist.")

    payload = {
        "audio_a_id": rec_a["id"],
        "audio_b_id": rec_b["id"],
        "audio_a_filename": rec_a["original_filename"],
        "audio_b_filename": rec_b["original_filename"],
        "objective_a": rec_a["analysis"]["objective_metrics"],
        "objective_b": rec_b["analysis"]["objective_metrics"],
        "ratings_a": req.ratings_a.model_dump(),
        "ratings_b": req.ratings_b.model_dump(),
        "winner": req.winner,
        "rationale": req.rationale.strip(),
    }
    return insert_comparison(payload)


@app.get("/api/comparisons")
def list_comparisons_endpoint(limit: int = Query(default=100, ge=1, le=500)) -> Dict[str, Any]:
    return {"comparisons": list_comparisons(limit=limit)}
