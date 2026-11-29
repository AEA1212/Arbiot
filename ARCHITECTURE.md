# Arbiot — Technical Architecture & API Reference

Detailed technical documentation of Arbiot's architecture, privacy & safety model, APIs, frameworks, tools, and repository structure for jury and developer evaluation.

For a role-by-role product walkthrough see [FEATURES.md](FEATURES.md); for local setup and demo instructions see [RUNNING.md](RUNNING.md).

---

## System Architecture

<p align="center">
  <img src="docs/arbiot-flow.svg" width="820"
       alt="Arbiot flow: guest chat, email and devices feed one inbox. Messages go to the AI assistant, events to the backend. The AI uses safe backend tools and answers the guest. The backend opens cases for the team, who replies or approves.">
</p>

### Core Subsystems

- **Unified Event Inbox (`backend/app/events.py`)** — Guest messages, emails, smart-lock telemetry, partner updates, check-ins/check-outs, and timers enter one ordered event stream driven by a simulated operations clock (`ENGINE_LOCK`-serialized).
- **Three Specialized Gemini Agents (`backend/app/llm/`)**:
  - `chat_agent.py` (`gemini-3.8-flash`): Answers one guest at a time via a forced function-calling loop (`mode="ANY"` ending in `finish`), scoped strictly to the logged-in `reservation_id`.
  - `email_agent.py` (`gemini-4-neon`, `thinking_level="high"`): Extracts dated property facts, redacts access codes into `[SECRET_n]` vault tokens, opens/updates cases, and drafts replies for human approval.
  - `case_agent.py` + `assist.py` (`gemini-3.8-flash`): Processes partner/field updates and generates on-demand case briefings & editable staff draft replies.
- **Deterministic Rules Engine (`backend/app/rules/engine.py`)** — Six idempotent, team-configurable rules that run without LLM involvement: `double_booking`, `lock_battery`, `amenity_out_of_order`, `door_code_changes`, `sla_overdue`, and `followups`.
- **Six Team Dashboards (`frontend/src/pages/TeamDashboard.tsx`, `TeamTools.tsx`)** — Dedicated workspaces for *Guest Communication*, *PM Berlin*, *PM Vienna*, *Guest Experience*, *Central Ops*, and *FinOps*, featuring **Cases**, **Schedule**, **Occupancy** (flats × nights grid with overlap detection), **Finance Sheet** (CSV export + channel/flat rollups), **Knowledge** (with expiry & dispute suppression), **Data**, and **Rules & Settings**.
- **Partner Portal (`backend/app/api/partner.py`, `frontend/src/pages/PartnerPortal.tsx`)** — Password-authenticated portal (PBKDF2-HMAC-SHA256 + brute-force lockout) for cleaning companies and tradespeople with time-windowed entry code access (`-2h` to `+8h` around the scheduled job) and extra-spend approval requests.
- **Guest Voice Mode (`backend/app/voice.py`, `frontend/src/components/VoiceMode.tsx`)** — Hands-free live conversation orb using Web Audio API RMS/VAD + `MediaRecorder` → Google Cloud EU Speech-to-Text v2 (`chirp_3`) → standard guardrailed chat pipeline → Google Cloud EU Text-to-Speech (`Chirp 3 HD`, voice `Kore`). Audio is never stored or logged.

---

## Privacy & Safety Guardrails

| Layer | Mechanism | Code |
|---|---|---|
| **Tenant isolation** | Guest tools are bound server-side to the verified `GuestSession.reservation_id`; the model cannot query other stays | [safe_view.py](backend/app/safe_view.py), [services/guest.py](backend/app/services/guest.py) |
| **Secret redaction & vault** | Door codes, lockbox PINs, phone numbers, and emails are stripped before LLM context assembly; codes in emails become `[SECRET_n]` tokens stored server-side | [redact.py](backend/app/redact.py), [safe_view.py](backend/app/safe_view.py) |
| **Hard pre-checks** | Regex guardrails detect emergencies (fire, gas, flood, 112), vulnerable guests (children, medical), safety hazards, money/refunds, and lockouts independently of the LLM | [llm/guardrails.py](backend/app/llm/guardrails.py) |
| **Guarded code release + output filter** | Access codes are released only under verified stay/fault conditions; `filter_secrets()` strips any unreleased secret from outgoing model text | [llm/guardrails.py](backend/app/llm/guardrails.py), [services/guest.py](backend/app/services/guest.py) |
| **Human-in-the-loop approvals** | Money/compensation, partner extra spend, owner/building emails, and knowledge additions require explicit human approval; cases require both fix confirmation and guest notification to close | [services/approvals.py](backend/app/services/approvals.py), [cases.py](backend/app/cases.py) |

---

## APIs, Frameworks & Tools Used

| Category | Technology | Purpose in Arbiot |
|---|---|---|
| **LLM & Reasoning** | Google Gemini API (`google-genai` SDK) | `gemini-3.8-flash` (chat, case updates, staff briefings) & `gemini-4-neon` with extended thinking (email triage) |
| **Voice / Speech (EU)** | Google Cloud Speech-to-Text v2 (`chirp_3`) & Text-to-Speech (`Chirp 3 HD`) | Multilingual auto-detect voice transcription & 24 kHz WAV reply synthesis in `eu` region (`google-auth`, `requests`) |
| **Backend Framework** | Python 3.12, FastAPI, Uvicorn | Async/threadpool REST API, static SPA serving, cache-busting middleware |
| **Database & ORM** | SQLModel (SQLAlchemy + Pydantic), SQLite (WAL mode) | Relational state for bookings, property hierarchy, cases, tasks, approvals, knowledge, secrets, and event timeline |
| **Frontend Framework** | React 19, TypeScript 5.8, Vite 6 | Single-page multi-role application (`/`, `/guest`, `/team/:id`, `/partner/:key`, `/simulator`, `/demo`) |
| **UI & Design System** | Bootstrap 5.3.9, Bootstrap Icons 1.13, Arbio `ark` CSS tokens | Light/dark editorial design system, responsive tables, occupancy grid, animated voice orb |
| **Modern Web APIs** | Web Audio API, `MediaRecorder`, Native `<dialog>` & Popover API, `@oddbird/popover-polyfill`, `@microsoft/focusgroup-polyfill`, `temporal-polyfill` | Live voice level analysis, accessible modals, persistent toasts, keyboard navigation |
| **Security & Dependency Hygiene** | Aikido Security (Autofix + patched packages) | Automated vulnerability scanning and patched backend dependencies (`starlette==0.38.6+aikido.1`) |
| **Testing & Linting** | `pytest`, `httpx`, ESLint 9, TypeScript (`tsc -b`) | 40 offline backend integration & guardrail tests + strict frontend type-checking & linting |
| **Cloud & Deployment** | Multi-stage Docker (Node 22 + Python 3.12 slim, non-root), Google Cloud Run (`europe-west3`), Firebase Hosting | Production container hosting with HTTPS custom domain rewrite at [arbiot.web.app](https://arbiot.web.app/) |

---

## REST API Reference

FastAPI serves five modular routers under `/api`:

| Router | Base Path | Key Endpoints | Auth / Scope |
|---|---|---|---|
| **Guest Chat & Voice** ([guest.py](backend/app/api/guest.py)) | `/api/guest` | `POST /login`, `POST /verify`, `GET /me`, `GET /messages`, `POST /chat`, `GET /voice/status`, `POST /voice/transcribe`, `GET /voice/speak/{message_id}` | Reservation + 6-digit SMS OTP → Bearer `GuestSession` token |
| **Operations & Cases** ([ops.py](backend/app/api/ops.py)) | `/api` | `GET /overview`, `GET /teams`, `GET /teams/{team}/cases`, `GET /cases/{id}`, `POST /cases/{id}/{note,status,flags,reassign,reply,suggest_reply}`, `POST /tasks/{id}/status`, `POST /jobs/{id}/assign`, `GET /approvals`, `POST /approvals/{id}/{approve,reject}`, `GET /notifications` | Internal staff dashboards |
| **Team Tools & FinOps** ([team_tools.py](backend/app/api/team_tools.py)) | `/api/teams/{team}` | `GET/POST /knowledge`, `PUT /api/knowledge/{kid}`, `GET /rules`, `PUT /api/settings/{key}`, `GET /data`, `GET /data/{table}`, `GET /schedule`, `GET /occupancy`, `GET /finance` | Team-scoped access (e.g. FinOps-only finance sheet, city-scoped PM views) |
| **Partner Portal** ([partner.py](backend/app/api/partner.py)) | `/api/partner` | `GET /directory`, `POST /login`, `GET /me`, `GET /jobs`, `POST /jobs/{id}/{status,problem,request}`, `GET /jobs/{id}/access` | PBKDF2 password + lockout → Bearer `PartnerSession` token; time-gated access codes |
| **Simulator & Replay** ([replay.py](backend/app/api/replay.py)) | `/api` | `GET /clock`, `POST /clock/{step,advance,play,pause}`, `GET/POST /events`, `POST /events/{id}/{trigger,skip}`, `GET /situations`, `POST /situations/{sid}/enable`, `GET /dev/sms`, `POST /dev/reset` | Demo control room |

---

## Repository Structure

```text
Arbiot/
├── backend/
│   ├── app/
│   │   ├── api/            # FastAPI routers: guest, ops, team_tools, partner, replay
│   │   ├── llm/            # Gemini wrapper, chat/email/case/assist agents, guardrails, prompts
│   │   ├── rules/          # Deterministic backend rules engine (double booking, locks, SLAs, codes)
│   │   ├── services/       # Guarded guest tools, approval execution, messaging
│   │   ├── main.py         # FastAPI app, lifespan seeding, background clock, SPA serving
│   │   ├── models.py       # SQLModel schema (Node, Reservation, Case, Task, Approval, Job, Secret...)
│   │   ├── voice.py        # Google Cloud EU STT v2 (chirp_3) + TTS (Chirp 3 HD) client
│   │   ├── partners.py     # Partner registry, skill matching, password hashing, access windows
│   │   └── redact.py / safe_view.py  # Secret vault & tenant-isolated LLM context builder
│   ├── tests/              # 40 offline pytest tests (guardrails, rules, partners, voice, teams)
│   └── requirements.txt
├── frontend/
│   ├── public/brand/       # Official Arbio light & dark brand logos + fonts
│   └── src/
│       ├── pages/          # Hub, GuestChat, TeamDashboard, TeamTools, PartnerPortal, Replay, Demo
│       ├── components/     # VoiceMode (orb + VAD), SnapWindow, BrandLogo, ThemeToggle, Toast
│       ├── lib/            # voice.ts (TTS reply player), sound.ts (Web Audio alerts)
│       └── styles/         # arbio-theme.css (Bootstrap 5.3 + Arbio ark design system)
├── data/                   # Property hierarchy, bookings, emails, situations, jobs
├── docs/                   # Architecture diagram (arbiot-flow.svg) & partner logos
├── Dockerfile              # Multi-stage production container (Node 22 + Python 3.12 non-root)
├── ARCHITECTURE.md         # This file (technical & API documentation)
├── FEATURES.md             # Full role-by-role feature walkthrough
└── RUNNING.md              # Detailed demo flow, partner logins, and voice setup
```

---

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `GEMINI_API_KEY` | *(empty)* | Google Gemini API key (required for live AI agents) |
| `GEMINI_MODEL_CHAT` | `gemini-3.8-flash` | Model for guest chat, case updates, and staff reply drafting |
| `GEMINI_MODEL_EMAIL` | `gemini-4-neon` | Model with extended thinking (`high`) for careful email triage |
| `ARBIO_LLM` | `1` | Set to `0` to run completely offline with deterministic safe handovers |
| `GCP_PROJECT` | *(empty)* | Google Cloud project ID enabling EU Voice Mode (STT/TTS) |
| `GCP_SPEECH_LOCATION` | `eu` | Google Cloud region for Speech-to-Text & Text-to-Speech |
| `ARBIO_VOICE` | `1` | Set to `0` to hide Voice Mode UI |
| `ARBIO_DB` | `backend/arbio.db` | SQLite database path (seeded automatically on first boot) |

---

## Verification & Testing

```bash
# Backend integration & guardrail test suite (runs fully offline)
cd backend && ../.venv/bin/python -m pytest -q tests

# Frontend type-check, build, and lint
cd frontend && npm run build && npm run lint
```
