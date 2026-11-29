# Arbiot

**Arbiot (Arbio + bot)** takes a guest problem from the first message to *fixed*.

Guests chat with an AI assistant that solves what it safely can. Everything else becomes a **case** for the right team, and the backend chases each case until the fix is confirmed and the guest has been told.

Built at **Big Berlin Hack 2026**.

<p align="center">
  <a href="https://arbiot.web.app/"><strong>Live Demo (arbiot.web.app)</strong></a> ·
  <a href="https://github.com/AEA1212/Arbiot/blob/main/FEATURES.md"><strong>Feature Tour</strong></a> ·
  <a href="https://github.com/AEA1212/Arbiot/blob/main/RUNNING.md"><strong>Setup &amp; Demo Flow</strong></a> ·
  <a href="https://github.com/AEA1212/Arbiot/blob/main/ARCHITECTURE.md"><strong>Architecture &amp; API Reference</strong></a> ·
  <a href="#partner-tech--hackathon-ecosystem"><strong>Partners</strong></a> ·
  <a href="#team"><strong>Team</strong></a>
</p>

> **Try it live:** [https://arbiot.web.app](https://arbiot.web.app)
>
> The Hub links directly to the World Simulator, live guest chats (with hands-free EU Voice Mode), all six team dashboards, the Partner Portal, and the guided Watch Demo walkthrough.

## The Problem & Solution

Short-term rental issues span guests, smart locks, cleaners, technicians, owners, and booking channels across cities and languages. Today, problems get lost across scattered chats and emails, while unconstrained chatbots risk leaking door codes, promising unauthorized refunds, or giving outdated answers.

**Arbiot** puts AI in the background and people in the foreground. Guardrailed Gemini agents answer routine multilingual guest questions (chat and EU voice) using verified, unexpired property data while keeping secrets in a server-side vault. Deterministic backend rules catch double bookings, low batteries, and missed deadlines, while humans approve money, safety, and case closure.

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
- Product & role walkthrough: [FEATURES.md](https://github.com/AEA1212/Arbiot/blob/main/FEATURES.md)
- Technical architecture, APIs, frameworks, guardrails & tools: [ARCHITECTURE.md](https://github.com/AEA1212/Arbiot/blob/main/ARCHITECTURE.md)
- Detailed demo flow, partner logins & EU voice setup: [RUNNING.md](https://github.com/AEA1212/Arbiot/blob/main/RUNNING.md)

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

Full setup options, environment variables, tests, and the demo flow are in [RUNNING.md](https://github.com/AEA1212/Arbiot/blob/main/RUNNING.md); full API, framework, and architecture documentation is in [ARCHITECTURE.md](https://github.com/AEA1212/Arbiot/blob/main/ARCHITECTURE.md).

## Team

- **Mohamed Assaleh** — [@m-assaleh](https://github.com/m-assaleh)
- **Ayman Abdeldayem** — [@AEA1212](https://github.com/AEA1212)
