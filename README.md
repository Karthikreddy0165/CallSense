# CallSense — Multilingual Voice AI & Speech Quality Evaluation Platform

**CallSense** is a full-stack platform combining:
1. **A Multilingual AI Voice Recovery Agent** (English, Hindi, Kannada, Telugu) backed by a compliance-enforcing finite state machine, **Sarvam Saaras** Speech-to-Text, **Sarvam Bulbul** Text-to-Speech, **Groq LLM** reasoning, and live borrower/loan data from **Loan Ledger**.
2. **A Speech Quality Evaluation & Acoustic QA Workbench** for inspecting audio waveforms and Mel spectrograms, computing deterministic signal metrics, reducing stationary background noise, scoring ASR accuracy (WER/CER), tagging timestamped speech errors, running A/B listening tests, and exporting evaluation datasets to CSV/JSON.

---

## Table of Contents

- [Core Modules & Features](#core-modules--features)
- [Architecture](#architecture)
- [Plain-English Guide to Audio & Speech Terms](#plain-english-guide-to-audio--speech-terms)
- [Setup & Installation](#setup--installation)
- [API Reference](#api-reference)
- [Speech Evaluation Methodology](#speech-evaluation-methodology)
- [Database Schema](#database-schema)
- [Known Limitations](#known-limitations)

---

## Core Modules & Features

### 1. Multilingual AI Voice Recovery Agent (`/voice-agent`)
- **Voice-In / Voice-Out Pipeline**: Record live via browser microphone (uncompressed 16-bit PCM WAV) or upload audio files (`.opus`, `.wav`, `.mp3`, `.ogg`, `.m4a`, `.webm`), transcribe with **Sarvam Saaras (`saaras:v4`)** (including language auto-detection and automatic Batch API routing for clips `> 30s`), generate compliant replies via **Groq (`openai/gpt-oss-120b`)**, and synthesize spoken responses with **Sarvam Bulbul (`bulbul:v3`)**.
- **Supported Languages**: English (`en-IN`), Hindi (`hi-IN`), Kannada (`kn-IN`), and Telugu (`te-IN`).
- **Live Loan Ledger Sync**: Connects read-only to the `loan_ledger` MongoDB (with backup JSON and mock borrower fallback) so you can select any open borrower, view their real loan given, paid total, outstanding balance, and due date, and test calls against their account.
- **Compliance State Machine**: Enforces 9 recovery states (`GREETING_VERIFY`, `ACCOUNT_OVERVIEW`, `PAYMENT_COMMITMENT`, `EXTENSION_REQUEST`, `PAYMENT_CLAIMED`, `HARDSHIP_SUPPORT`, `BALANCE_DISPUTE`, `HUMAN_ESCALATION`, `DO_NOT_CONTACT`):
  - Discloses AI identity and protects financial details until borrower identity is verified (with an optional *"Skip identity check"* toggle for testing mid-call recordings).
  - Never marks a loan paid from a voice claim alone (requests UTR/reference and escalates).
  - Escalates disputes and financial hardship calmly and respects Do-Not-Contact requests immediately.
- **Persistent Call History**: Saves transcripts, state flags, borrower profiles, and both user/agent audio URLs to SQLite so conversations survive page refreshes.

### 2. Speech Quality Evaluation & Acoustic Analysis (`/audio-analysis`)
- **Multi-Format Audio Decoding**: Supports WAV, FLAC, OGG (`soundfile`), and MP3, Opus, M4A, AAC, WebM (`av` / PyAV) without requiring a system FFmpeg binary.
- **Interactive Visualizations**: Click-to-seek amplitude **waveform** (highlighting silence regions in slate and clipping bursts in red) and **Mel spectrogram** (`48` Mel bands).
- **Plain-English Signal Verdict & Objective Metrics**: Computes duration, sample rate, channels, file size, RMS energy (linear + dBFS), peak amplitude, crest factor, zero-crossing rate, clipping %, silence %, and defensible noise-floor SNR.
- **Background Noise Reduction**: Includes 1-click speech-preserving noise reduction using smoothed 2D spectral gating (`noisereduce`) via `POST /api/audio/{audio_id}/denoise` to attenuate background noise without clipping or cutting out speech.
- **ASR Accuracy & Human Listening Tests**: Computes Word Error Rate (**WER**) and Character Error Rate (**CER**) against a reference transcript, and collects human **1–5** ratings (*Naturalness, Intelligibility, Pronunciation, Overall Quality*) strictly separated from objective signal measurements.

### 3. Timestamped Speech Error Annotation (`/annotations`)
- Click start/end timestamps directly on the waveform and log defects across 9 categories:
  - `Clipping`, `Silence`, `Background noise`, `Pronunciation error`, `Speech unintelligibility`, `Gender/voice mismatch`, `Unnatural prosody`, `Incorrect transcription`, `Other`
- Supports 4 severity levels (`low`, `medium`, `high`, `critical`), annotator notes, and multiple annotations per recording.

### 4. A/B Speech Comparison (`/ab-comparison`)
- Side-by-side comparison of **Sample A** and **Sample B** (e.g., noisy original vs. denoised output, or two TTS voices) with independent audio players, waveforms, objective signal stats, separate Naturalness/Intelligibility ratings, and human winner + rationale capture. No automated winner is declared from heuristics.

### 5. Overview & History (`/`, `/history`)
- **Overview (`/`)**: Live SQLite counts (recordings evaluated, annotations, mean human rating, detected audio issues), recent evaluations, and an error-category bar chart.
- **History (`/history`)**: Unified logbook of **Voice Agent Calls** (with transcript + audio modal), **Speech Evaluations**, **A/B Comparisons**, raw **JSON** inspection, and **CSV export**.

---

## Architecture

```mermaid
flowchart LR
    UI["Next.js App Router UI (Port 3000)"] -->|REST + FormData| API["FastAPI Backend (Port 8000)"]
    API --> Audio["Audio Engine (soundfile / PyAV / librosa / SciPy)"]
    API --> Sarvam["Sarvam AI SDK (Saaras v4 STT + Bulbul v3 TTS)"]
    API --> Agent["Recovery FSM + Groq LLM (openai/gpt-oss-120b)"]
    Agent -.->|Read-Only Sync| Ledger["Loan Ledger MongoDB / Backup JSON"]
    API --> DB["SQLite (callsense.db) + Local Audio Store"]
```

### Project Structure

```text
callSense/
├── backend/
│   ├── main.py                 # FastAPI routes, validation, CORS
│   ├── requirements.txt        # Python dependencies
│   ├── .env.example            # Environment variable template
│   ├── audio/
│   │   ├── analyzer.py         # Multi-format decoder & full analysis pipeline
│   │   ├── metrics.py          # RMS, clipping, silence, SNR, waveform, spectrogram
│   │   └── denoise.py          # Speech-preserving 2D smoothed noise reduction
│   ├── speech/
│   │   ├── asr.py              # Sarvam Saaras (REST <=30s, Batch job >30s)
│   │   └── tts.py              # Sarvam Bulbul WAV synthesis
│   ├── agent/
│   │   ├── ledger.py           # Loan Ledger MongoDB + backup JSON connector
│   │   ├── state_machine.py    # 9-state compliant FSM & multilingual intent rules
│   │   └── conversation.py     # Groq/OpenAI/Gemini/Sarvam LLM + fallback templates
│   ├── evaluation/
│   │   ├── scoring.py          # Levenshtein WER/CER & 1-5 subjective validation
│   │   └── annotations.py      # 9-category speech error taxonomy validation
│   └── storage/
│       └── repository.py       # SQLite persistence, audio storage, CSV export
└── frontend/
    ├── app/
    │   ├── page.tsx            # Overview dashboard
    │   ├── voice-agent/        # Multilingual AI Voice Recovery Agent
    │   ├── audio-analysis/     # Acoustic QA, noise reduction & listening tests
    │   ├── ab-comparison/      # Side-by-side A/B speech comparison
    │   ├── annotations/        # Timestamped speech error tagging
    │   └── history/            # Call history, evaluations, JSON & CSV export
    ├── components/             # Sidebar, WaveformViewer, SpectrogramViewer, AudioRecorderButton
    ├── lib/                    # Typed API client & 16-bit PCM WAV mic recorder
    └── types/                  # Shared TypeScript interfaces
```

---

## Plain-English Guide to Audio & Speech Terms

If you are new to speech processing, here is what each term in the UI means:

| Term | Plain-English Meaning |
| :--- | :--- |
| **Waveform** | A drawing of loudness over time. Tall blue bars = speaking; flat line = quiet. |
| **Spectrogram** | A heat map of frequencies (low bass at the bottom, sharp *"s"/"sh"* sounds at the top). |
| **Sample Rate (`Hz`)** | Audio resolution (snapshots per second). `16,000 Hz` is standard speech AI; `48,000 Hz` is high-definition. |
| **RMS Energy (`dBFS`)** | Average loudness (`0 dBFS` is max; `-20 dBFS` is normal speech; below `-38 dBFS` is very quiet). |
| **Clipping (`%`)** | Harsh crackling distortion when audio hits the digital ceiling (`|x| >= 0.99`). `0%` is clean. |
| **Silence (`%`)** | Percentage of dead air / empty pauses (`>= 0.25s`). |
| **Approx. SNR (`dB`)** | How much louder the voice is than background noise. `25+ dB` is clean; `<12 dB` is noisy; `N/A` means no pause was found to measure background noise. |
| **WER / CER** | Word / Character Error Rate comparing what the ASR heard vs. the ground-truth text (`0%` = exact match). |
| **Objective vs. Subjective** | Objective = deterministic measurements from the waveform; Subjective = 1–5 human listening scores. |

---

## Setup & Installation

### Prerequisites
- Python **3.11** or **3.12** (tested with Python 3.12)
- Node.js **20+** and npm

### 1. Backend Setup

```bash
cd backend
python3.12 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
```

Edit `backend/.env` with your keys (never commit `.env` to Git):

```env
SARVAM_API_KEY=your_sarvam_api_key
LLM_PROVIDER=groq
GROQ_API_KEY=your_groq_api_key
GROQ_MODEL=openai/gpt-oss-120b
CORS_ORIGINS=http://localhost:3000
```

Start the FastAPI server:

```bash
uvicorn main:app --reload --port 8000
```

### 2. Frontend Setup

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:3000`.

### 3. Single-Service Railway / Docker Deployment (Root `Dockerfile`)

The repository root includes [Dockerfile](Dockerfile), [railway.toml](railway.toml), and [start.sh](start.sh), which bundle the Next.js frontend, FastAPI backend, and an Nginx reverse proxy on `$PORT` inside a single container (no Root Directory override or CORS setup required).

On **Railway**:
1. Connect `Karthikreddy0165/CallSense` (leave Root Directory as `/`).
2. Add environment variables (`SARVAM_API_KEY`, `LLM_PROVIDER=groq`, `GROQ_API_KEY`, `GROQ_MODEL=openai/gpt-oss-120b`, `LOAN_LEDGER_MONGODB_URI`).
3. Optional: mount a persistent volume at `/app/backend/data`.

### 4. Docker Compose (Two-Container Stack)

Make sure `backend/.env` exists (copied from `backend/.env.example`), then run:

```bash
docker compose up --build -d
```

For a remote server/VM, pass your server's public backend URL and CORS origin:

```bash
NEXT_PUBLIC_API_URL=http://YOUR_SERVER_IP:8000 CORS_ORIGINS=http://YOUR_SERVER_IP:3000 docker compose up --build -d
```

*Note: If `SARVAM_API_KEY` is omitted, all local acoustic analysis, noise reduction, annotations, A/B comparisons, and CSV exports continue to work normally; `/api/audio/transcribe` and `/api/audio/generate` return HTTP `503` with a clear configuration message rather than faking responses.*

---

## API Reference

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/health` | Backend health and external service readiness (`sarvam_asr`, `sarvam_tts`, `llm`) |
| `GET` | `/api/overview` | Aggregated DB stats, error category counts, recent activity |
| `GET` | `/api/ledger/loans` | Open/all borrowers synced read-only from Loan Ledger (`?status=OPEN&refresh=false`) |
| `POST` | `/api/audio/analyze` | Upload audio and compute metadata, objective metrics, waveform, and Mel spectrogram |
| `POST` | `/api/audio/{audio_id}/denoise` | Apply STFT spectral noise reduction and store `<name>_denoised.wav` |
| `GET` | `/api/audio` | List analyzed recordings |
| `GET` | `/api/audio/{audio_id}/file` | Stream stored audio file |
| `POST` | `/api/audio/transcribe` | Transcribe via Sarvam Saaras (`saaras:v4` REST `<=30s`, Batch job `>30s`) |
| `POST` | `/api/audio/generate` | Synthesize WAV speech via Sarvam Bulbul (`bulbul:v3`) |
| `POST` | `/api/agent/message` | Advance multilingual recovery agent FSM + LLM reply |
| `GET` | `/api/conversations` | List persisted Voice Agent calls |
| `GET` | `/api/conversations/{id}` | Retrieve a single call transcript & state |
| `POST` | `/api/evaluations` | Save structured evaluation (objective metrics + optional WER/CER + 1–5 human scores) |
| `GET` | `/api/evaluations` | List saved evaluations |
| `GET` | `/api/evaluations/export` | Download all evaluations as `callsense_evaluations.csv` |
| `POST` | `/api/annotations` | Create a timestamped error annotation |
| `GET` | `/api/annotations` | List annotations (`?audio_id=...`) |
| `DELETE` | `/api/annotations/{id}` | Delete an annotation |
| `POST` | `/api/comparisons` | Save A/B comparison ratings, winner, and rationale |
| `GET` | `/api/comparisons` | List saved A/B comparisons |

---

## Speech Evaluation Methodology

CallSense enforces strict separation between **objective signal metrics** and **subjective human listening scores**:

1. **Objective Signal Layer (Computed from PCM samples)**:
   - **Clipping**: Samples with `|x| >= 0.99`, merged within `50 ms` windows; `is_clipped` flagged at `>= 0.01%` or `>= 10` samples.
   - **Silence**: Short-time RMS across `25 ms` frames (`10 ms` hop) compared against `clamp(peak_db - 28, -55, -40)` dBFS, merged into segments `>= 0.25 s`.
   - **SNR**: Computed from active speech frames (`> threshold + 3 dB`) vs. median noise-floor frame power (`<= threshold`, `>= 10` frames, power `> 1e-10`). Omitted as `null` (`N/A`) whenever no defensible noise floor exists.
   - **WER & CER**: Levenshtein edit distance on NFKC-normalized text when both reference and hypothesis transcripts are provided.
2. **Subjective Human Layer (`1–5` scale)**:
   - Naturalness, Intelligibility, Pronunciation, and Overall Quality are entered manually by human evaluators—never estimated from signal heuristics.

---

## Database Schema

Stored locally in SQLite (`backend/data/callsense.db`) with audio blobs in `backend/data/audio/`:

- `audio_files` — file metadata + serialized acoustic analysis JSON
- `transcriptions` — Saaras transcripts, detected language, confidence, timestamps
- `evaluations` — combined objective metrics + WER/CER + optional subjective ratings
- `annotations` — timestamp spans, category, severity, description, notes
- `comparisons` — Sample A vs Sample B metrics, ratings, winner, rationale
- `conversations` — Voice Agent call history, borrower profile, FSM flags, message audio links

---

## Known Limitations

- **Noise Reduction Scope**: `POST /api/audio/{audio_id}/denoise` uses smoothed non-stationary spectral gating (`noisereduce` with `prop_decrease=0.58`, `freq_mask_smooth_hz=600`, `time_mask_smooth_ms=60`); it lowers background noise while keeping speech intact, though severe reverberation or overlapping speakers cannot be fully separated.
- **Batch Latency on Long Audio**: Audio files longer than 30 seconds automatically route through Sarvam's async Batch API (`speech_to_text_job`), which adds ~6–15 seconds of upload/polling latency.
- **Single-Node Local Storage**: Designed as a single-user local QA & prototyping platform without user authentication or cloud blob storage.
