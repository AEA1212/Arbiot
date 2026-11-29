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

**Documentation:**
- Product & role walkthrough: [FEATURES.md](FEATURES.md)
- Technical architecture, APIs, frameworks, guardrails & tools: [ARCHITECTURE.md](ARCHITECTURE.md)
- Detailed demo flow, partner logins & EU voice setup: [RUNNING.md](RUNNING.md)

## Partner Tech & Hackathon Ecosystem

Built at **Big Berlin Hack 2026** with our track and technology partners:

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

- **Arbio** — Track partner: hospitality property hierarchy, operational workflows, real-world situations, and the Arbio `ark` design system.
- **Google DeepMind & Google Gemini** — Core AI agents (`gemini-3.8-flash` & `gemini-4-neon` with extended thinking via `google-genai`) and EU Voice Mode (Google Cloud Speech-to-Text v2 `chirp_3` & Text-to-Speech `Chirp 3 HD`).
- **Aikido** — Active repository security scanning and automated dependency patching (`backend/requirements.txt`).
- **Gradium & Tavily** — Big Berlin Hack 2026 partner technologies aligned with Arbiot's roadmap for streaming voice agents and grounded external concierge search.

## Setup & Installation

Only needed if you want to run or change the code locally; otherwise use [arbiot.web.app](https://arbiot.web.app/).

### Prerequisites
- Python **3.11+** and Node.js **20+**
- A Gemini API key (`GEMINI_API_KEY`) — optional if running offline (`ARBIO_LLM=0`)

### Run locally

```bash
git clone https://github.com/AEA1212/Arbiot.git
cd Arbiot
cp .env.example .env          # add your GEMINI_API_KEY
python3 -m venv .venv && .venv/bin/pip install -r backend/requirements.txt
cd frontend && npm install && npm run build && cd ..
cd backend && ../.venv/bin/uvicorn app.main:app --port 8000
```

Open http://localhost:8000 for links to the simulator, the guest chat, every team dashboard, and the partner portal.

### Run with Docker

```bash
docker build -t arbiot .
docker run -p 8080:8080 -e GEMINI_API_KEY="your-key" arbiot
```

### Tests

```bash
cd backend && ../.venv/bin/python -m pytest -q tests   # runs offline (40 tests)
```

Full setup options, environment variables, and the demo flow are in [RUNNING.md](RUNNING.md); full API, framework, and architecture documentation is in [ARCHITECTURE.md](ARCHITECTURE.md).

## Team

- **Mohamed Assaleh** — [@m-assaleh](https://github.com/m-assaleh)
- **Ayman Abdeldayem** — [@AEA1212](https://github.com/AEA1212)
