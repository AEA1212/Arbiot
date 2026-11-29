# Arbiot: how to run it

A standalone guest chatbot plus team dashboards. The LLM (Gemini) solves what it safely can. Everything else becomes a
**case** for the most relevant team, and a deterministic backend keeps the data consistent.

The live version runs at **https://arbiot.web.app/**. You only need the steps below to run it on your own machine.

## Setup (once)

```bash
python3 -m venv .venv && .venv/bin/pip install -r backend/requirements.txt
cd frontend && npm install && npm run build && cd ..
```

Create `.env` in the repo root. It is gitignored, so never commit it:

```
GEMINI_API_KEY=...
GEMINI_MODEL_CHAT=gemini-3.8-flash     # optional
GEMINI_MODEL_EMAIL=gemini-4-neon       # optional, the careful email path (thinking on)
```

## Run

```bash
cd backend && ../.venv/bin/uvicorn app.main:app --port 8000
```

Open http://localhost:8000. The built frontend is served by FastAPI. For frontend development, run `npm run dev` in
`frontend/` and open http://localhost:5173 (it proxies `/api` to port 8000).

The database (`backend/arbio.db`) is created and seeded on first start. Use **Replay → Reset simulation** to start over.

Environment switches:
- `ARBIO_LLM=0`: no LLM calls. Every agent falls back to a safe handover.
- `ARBIO_SITUATIONS=all`: schedule every situation, not only S01, S02, S05 and S10.
- `ARBIO_BOOTSTRAP=all`: at 10:00, re-process every waiting conversation, not only the demo ones.

## Pages (each has its own link)

| URL | Who uses it |
|---|---|
| `/` | Navigation hub with live counts. Every link opens in a new tab |
| `/simulator` | Control room: clock (next event, +15 min, play), "If …" triggers, inject events, SMS outbox, reset |
| `/team/guest_comm_de_at`, `/team/property_management_de`, `/team/property_management_at`, `/team/guest_experience`, `/team/central_ops`, `/team/finops` | One page per team with up to six tabs: **Cases**, **Schedule**, **Occupancy** (flats × nights timeline where applicable), **Knowledge** (entries the team maintains, AI suggestions to approve), **Data** (the team's read-only view of the database) and **Rules & settings** (rules the team owns, plus shared settings). Deep links: `#schedule`, `#occupancy`, `#knowledge`, `#data`, `#rules` |
| `/guest` or `/guest?r=<reservation number>` | The guest's own chat. The `r` link prefills the booking number, and each guest link keeps its own login, so several guests can be open side by side |

## Demo flow

1. Open `/` and from there `/simulator`. The clock starts at Sat 28.11. 10:00. Click **Next event**: the first step processes the mailbox and the waiting chats.
2. Open the team dashboards you need (for example PM Berlin and Guest Communication). Cases are sorted by priority and due time, and "Who still has to do what" lists the tasks across teams. Approvals are AI drafts and money. **Brief me + draft reply** helps the person who takes over.
3. Open a guest from the hub (for example Daniel for S02). The SMS code shows on the login page in demo mode. Chat as the guest while the simulator runs.
4. In a team's **Knowledge** tab: every entry has an expiry date, and expired or disputed entries are never shown to the AI. Apartment knowledge belongs to that city's Property Management and to Guest Communication. In **Rules & settings** a team changes its own rules (for example the battery threshold for the PM teams, or the double-booking window for Central Ops). The backend uses the new value from the next event.

## Safety model, in short
- Guest tools are bound to the logged-in reservation on the server. The LLM cannot choose another reservation.
- The LLM context holds one guest (or one email) plus the unit chain, valid knowledge and dated facts. Codes, phone numbers and email addresses are redacted. Codes found in emails become `[SECRET_n]` tokens and are stored server side.
- Codes reach a guest only through guarded services (stay window, open lockout case, technical evidence). An output filter removes any code that was not released in that turn.
- Money, outbound messages from emails/cases, and anything about owners need a human approval. Children, illness and danger always escalate to a human. A case closes only when the fix is confirmed **and** the guest has been told.

## Tests

```bash
cd backend && ../.venv/bin/python -m pytest -q tests     # runs offline (LLM disabled)
```

## Partner portal logins (prototype)

Partners log in at `/partner/<company>` with a password. Only a salted hash is stored on the server. For the prototype, each
account's password is also shown on the login page (endpoint `/api/partner/prototype-passwords/…`: remove before real use).
After 5 wrong passwords an account waits a minute.

| Company (`/partner/…`) | Company account (dispatch) | Named accounts |
|---|---|---|
| `cleancrew-berlin` | `cleancrew-2026` | Olena Shevchenko `olena-2026` · Ana Popescu `ana-2026` |
| `sauber-co-wien` | `sauber-2026` | Mirela Kovač `mirela-2026` · Dario Lukić `dario-2026` |
| `haustechnik-kowalczyk` | `haustechnik-2026` | – |
| `elektroblitz-berlin` | `elektroblitz-2026` | – |
| `installateur-wagner` | `installateur-2026` | – |
| `schadlingsfrei-wien` | `schadlingsfrei-2026` | – |

## Voice chat (guest)

The guest chat has a **microphone** (record up to 1 minute; the transcript lands in the message box so the guest can check
it before sending), a **speaker** on every reply, and a **Read replies aloud** switch. Voice is only a way in and out of
the normal chat: what the guest sends still goes through the same AI, guardrails, cases and approvals.

- Speech-to-Text: Google Cloud Speech-to-Text v2, model `chirp_3`, automatic language detection.
- Text-to-Speech: Google Cloud Text-to-Speech, Chirp 3 HD voice `Kore` in the reply's language.
- Both run in the **EU** region (`GCP_SPEECH_LOCATION=eu`). Audio is never stored or logged.

Setup (once): enable *Cloud Speech-to-Text API* and *Cloud Text-to-Speech API* in the project, then
```bash
gcloud auth application-default login
gcloud auth application-default set-quota-project <PROJECT_ID>
```
and set `GCP_PROJECT=<PROJECT_ID>` in `.env`. (Or use a service account key: `GOOGLE_APPLICATION_CREDENTIALS=backend/.secrets/<key>.json`,
that folder is gitignored.) Without `GCP_PROJECT`, or with `ARBIO_VOICE=0`, the voice buttons are hidden.
Browsers allow the microphone only on `localhost` or HTTPS.
