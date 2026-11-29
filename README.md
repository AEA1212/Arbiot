# Arbiot

**Arbiot (Arbio + bot).** It takes a guest problem from the first message to *fixed*. Built for the Arbio track at BIG BERLIN HACK 2026.

Guests chat with an AI assistant that solves what it safely can. Everything else becomes a **case** for the right team, and the backend chases each case until the fix is confirmed and the guest has been told.

**Try it live: [arbiot.web.app](https://arbiot.web.app/)**. No setup needed. The hub links to the simulator, the guest chats, every team dashboard and the partner portal.

## How it works

<p align="center">
  <img src="docs/arbiot-flow.svg" width="820"
       alt="Arbiot flow: guest chat, email and devices feed one inbox. Messages go to the AI assistant, events to the backend. The AI uses safe backend tools and answers the guest. The backend opens cases for the team, who replies or approves.">
</p>

- **One inbox.** Guest messages, emails, lock alerts, cleaner updates and timers are all stored as events.
- **AI with limits (Gemini).** The AI sees one guest at a time and can only act through backend tools. Door codes are hidden from it.
- **Rules without AI.** The backend checks for double bookings, low lock batteries, broken equipment, door-code changes and missed deadlines.
- **People decide.** Money, safety, anything sent to owners or building management, and closing a case all need a person.
- **Team dashboards.** Each team gets cases, a schedule, its knowledge (with expiry dates), its data, and the rules it owns.

The full feature tour, for guests, teams, partners and the demo, is in [FEATURES.md](FEATURES.md).

## Run locally

Only needed if you want to change the code; otherwise use [arbiot.web.app](https://arbiot.web.app/).

```bash
cp .env.example .env          # add your GEMINI_API_KEY
python3 -m venv .venv && .venv/bin/pip install -r backend/requirements.txt
cd frontend && npm install && npm run build && cd ..
cd backend && ../.venv/bin/uvicorn app.main:app --port 8000
```

Open http://localhost:8000 for links to the simulator, the guest chat and every team.
Details and the demo flow are in [RUNNING.md](RUNNING.md).