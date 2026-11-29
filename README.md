# Arbiot

**AI in the background. People in the foreground.**

**Arbiot** takes a guest problem from the first message to *fixed*. Every workspace opens at its own URL: guests chat or talk through their stay sanctuary, each operations team manages cases, knowledge, and deterministic rules, external partners handle field jobs, and the simulator replays real-world events around them. Built at **Big Berlin Hack 2026**.

<p align="center">
  <a href="https://arbiot.web.app/"><strong>Live Demo (arbiot.web.app)</strong></a> ·
  <a href="FEATURES.md"><strong>Feature Tour</strong></a> ·
  <a href="RUNNING.md"><strong>Setup &amp; Demo Flow</strong></a> ·
  <a href="#api-reference"><strong>API Reference</strong></a> ·
  <a href="#team"><strong>Team</strong></a>
</p>

> **Try it live:** [https://arbiot.web.app/](https://arbiot.web.app/) — no local setup required. The Hub links directly to the World Simulator, live guest chats (with hands-free EU Voice Mode), all six team dashboards, the Partner Portal, and the guided Watch Demo walkthrough.

---

## Partner Tech & Hackathon Ecosystem

Built at **Big Berlin Hack 2026** alongside our track and technology partners:

<table align="center">
  <tr>
    <td align="center" width="240" height="76">
      <a href="https://arbio.com">
        <picture>
          <source media="(prefers-color-scheme: dark)" srcset="frontend/public/brand/arbio-logo-white.png">
          <img src="frontend/public/brand/arbio-logo-black.png" alt="Arbio" height="28">
        </picture>
      </a>
    </td>
    <td align="center" width="240" height="76">
      <a href="https://deepmind.google">
        <picture>
          <source media="(prefers-color-scheme: dark)" srcset="docs/logos/google-deepmind-dark.svg">
          <img src="docs/logos/google-deepmind.svg" alt="Google DeepMind" height="24">
        </picture>
      </a>
    </td>
    <td align="center" width="240" height="76">
      <a href="https://ai.google.dev">
        <picture>
          <source media="(prefers-color-scheme: dark)" srcset="docs/logos/google-gemini-dark.svg">
          <img src="docs/logos/google-gemini.svg" alt="Google Gemini" height="28">
        </picture>
      </a>
    </td>
  </tr>
  <tr>
    <td align="center" width="240" height="76">
      <a href="https://gradium.ai">
        <picture>
          <source media="(prefers-color-scheme: dark)" srcset="docs/logos/gradium-dark.svg">
          <img src="docs/logos/gradium.svg" alt="Gradium" height="24">
        </picture>
      </a>
    </td>
    <td align="center" width="240" height="76">
      <a href="https://www.aikido.dev">
        <picture>
          <source media="(prefers-color-scheme: dark)" srcset="docs/logos/aikido-dark.svg">
          <img src="docs/logos/aikido.svg" alt="Aikido" height="24">
        </picture>
      </a>
    </td>
    <td align="center" width="240" height="76">
      <a href="https://www.tavily.com">
        <picture>
          <source media="(prefers-color-scheme: dark)" srcset="docs/logos/tavily-dark.svg">
          <img src="docs/logos/tavily.svg" alt="Tavily" height="30">
        </picture>
      </a>
    </td>
  </tr>
</table>

- **Arbio** — Hackathon track partner: property hierarchy (company → city → building → unit), operational teams, real hospitality situations, and the official Arbio `ark` design language.
- **Google DeepMind & Google Gemini** — Core reasoning and tool-calling agents via the official `google-genai` SDK (`gemini-3.8-flash` for low-latency guest chat, case triage, and staff reply drafting; `gemini-4-neon` with extended thinking for careful email analysis), plus Google Cloud Speech-to-Text v2 (`chirp_3`) and Text-to-Speech (`Chirp 3 HD`) in the EU region.
- **Aikido** — Active repository security scanning and automated dependency patching (Aikido Autofix PRs & patched packages in `backend/requirements.txt`).
- **Gradium & Tavily** — Big Berlin Hack 2026 partner technologies aligned with Arbiot's roadmap for ultra-low-latency streaming voice agents (Gradium) and grounded external local-area search for concierge answers (Tavily).

---

## The Problem & Solution

Short-term rental operations span guests, smart locks, cleaners, technicians, building management, property owners, and booking channels across multiple cities and languages. When something breaks — a dead smart-lock battery, a double booking, a missing heating fix, or a door code change — information lives across disconnected chats and emails, and an unconstrained chatbot risks leaking access codes, promising unauthorized refunds, or giving stale answers.

**Arbiot** solves this with a strict separation of responsibilities:

1. **Guests** get instant, multilingual 24/7 chat and hands-free **EU Voice Mode** grounded in live reservation, property-chain, and unexpired knowledge data.
2. **Gemini Agents** handle routine questions and structured triage strictly through server-scoped tools — never seeing raw secrets, phone numbers, or other guests' bookings.
3. **Deterministic Backend Rules (No AI)** continuously catch double bookings, low smart-lock batteries, broken equipment before arrivals, upcoming door-code changes, and missed SLA deadlines.
4. **People Decide** on money, refunds, owner/building emails, safety escalations, and closing cases (a case only closes once the fix is confirmed **and** the guest has been notified).
5. **External Partners** (cleaning crews and technicians) work from a scoped Partner Portal with time-windowed entry codes and two-way task sync with internal cases.

---

## Architecture & How It Works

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
- **Partner Portal (`backend/app/api/partner.py`, `frontend/src/pages/PartnerPortal.tsx`)** — Password-authenticated portal (PBKDF2-HMAC-SHA256 + lockout) for cleaning companies and tradespeople with time-windowed code access (`-2h` to `+8h` around scheduled job) and extra-spend approval requests.
- **Guest Voice Mode (`backend/app/voice.py`, `frontend/src/components/VoiceMode.tsx`)** — Hands-free live conversation orb using Web Audio API RMS/VAD + `MediaRecorder` → Google Cloud EU Speech-to-Text v2 (`chirp_3`) → standard guardrailed chat pipeline → Google Cloud EU Text-to-Speech (`Chirp 3 HD`, voice `Kore`). Audio is never stored or logged.

### Privacy & Safety Guardrails

| Layer | Mechanism | Code |
|---|---|---|
| **Tenant isolation** | Guest tools are bound server-side to the verified `GuestSession.reservation_id`; the model cannot query other stays | [safe_view.py](backend/app/safe_view.py), [services/guest.py](backend/app/services/guest.py) |
| **Secret redaction & vault** | Door codes, lockbox PINs, phone numbers, and emails are stripped before LLM context assembly; codes in emails become `[SECRET_n]` tokens stored server-side | [redact.py](backend/app/redact.py), [safe_view.py](backend/app/safe_view.py) |
| **Hard pre-checks** | Regex guardrails detect emergencies (fire, gas, flood, 112), vulnerable guests (children, medical), safety hazards, money/refunds, and lockouts independently of the LLM | [llm/guardrails.py](backend/app/llm/guardrails.py) |
| **Guarded code release + output filter** | Access codes are released only under verified stay/fault conditions; `filter_secrets()` strips any unreleased secret from outgoing model text | [llm/guardrails.py](backend/app/llm/guardrails.py), [services/guest.py](backend/app/services/guest.py) |
| **Human-in-the-loop approvals** | Money/compensation, partner extra spend, owner/building emails, and knowledge additions require explicit human approval; cases require both fix confirmation and guest notification to close | [services/approvals.py](backend/app/services/approvals.py), [cases.py](backend/app/cases.py) |

For a complete user-facing walkthrough of every screen and workflow, see [FEATURES.md](FEATURES.md).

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
| **Testing & Linting** | `pytest`, `httpx`, ESLint 9, TypeScript (`tsc -b`) | 40 offline backend integration & guardrail tests + strict frontend type-checking & linting |
| **Cloud & Deployment** | Multi-stage Docker (Node 22 + Python 3.12 slim, non-root), Google Cloud Run (`europe-west3`), Firebase Hosting | Production container hosting with HTTPS custom domain rewrite at [arbiot.web.app](https://arbiot.web.app/) |

---

## API Reference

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
├── data/                   # Arbio hackathon property graph, bookings, emails, situations, jobs
├── docs/                   # Architecture diagram (arbiot-flow.svg) & partner logos
├── Dockerfile              # Multi-stage production container (Node 22 + Python 3.12 non-root)
├── FEATURES.md             # Full role-by-role feature walkthrough
└── RUNNING.md              # Detailed demo flow, partner logins, and voice setup
```

---

## Setup & Installation

> **No setup needed to evaluate:** the live deployment runs at [https://arbiot.web.app/](https://arbiot.web.app/).

### Prerequisites
- Python **3.11+** (tested on 3.12)
- Node.js **20+** & npm
- A **Gemini API key** (`GEMINI_API_KEY`) — optional if running offline (`ARBIO_LLM=0`)
- *(Optional for Voice Mode)* A Google Cloud project with **Cloud Speech-to-Text API** and **Cloud Text-to-Speech API** enabled + Application Default Credentials

### Local Installation

```bash
git clone https://github.com/AEA1212/Arbiot.git
cd Arbiot

# 1. Configure environment (never commit .env)
cp .env.example .env
# Edit .env and add your GEMINI_API_KEY (and optional GCP_PROJECT for voice)

# 2. Backend dependencies
python3 -m venv .venv
.venv/bin/pip install -r backend/requirements.txt

# 3. Frontend build
cd frontend && npm install && npm run build && cd ..

# 4. Run the unified server (FastAPI serves API + built React app)
cd backend && ../.venv/bin/uvicorn app.main:app --port 8000
```

Open **http://localhost:8000** for the Hub (links to the Simulator, Guest Chats, all 6 Team Dashboards, Partner Portal, and Watch Demo).

For frontend hot-reload during development, run `npm run dev` inside `frontend/` (http://localhost:5173 proxies `/api` to port `8000`).

### Environment Variables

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

### Run with Docker

```bash
docker build -t arbiot .
docker run -p 8080:8080 -e GEMINI_API_KEY="your-key" arbiot
```

### Run Automated Tests & Checks

```bash
# Backend integration & guardrail test suite (runs fully offline)
cd backend && ../.venv/bin/python -m pytest -q tests

# Frontend type-check, build, and lint
cd frontend && npm run build && npm run lint
```

Detailed demo walkthrough steps, prototype partner credentials, and EU Voice Mode setup are documented in [RUNNING.md](RUNNING.md).

---

## Team

Built at **Big Berlin Hack 2026** by:

- **Mohamed Assaleh** — [@m-assaleh](https://github.com/m-assaleh)
- **Ayman Abdeldayem** — [@AEA1212](https://github.com/AEA1212)
