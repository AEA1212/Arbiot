# What Arbiot can do

This page walks through Arbiot as each person sees it: the guest, the teams, the cleaners and technicians, and the person running the demo. Try it live at [arbiot.web.app](https://arbiot.web.app/), or run it yourself with [RUNNING.md](RUNNING.md).

## Contents

1. [For guests](#1-for-guests)
   - 1.1 [Chat](#11-chat) · 1.2 [Voice mode](#12-voice-mode) · 1.3 [Kept safe](#13-kept-safe)
2. [For the teams](#2-for-the-teams)
   - 2.1 [The teams](#21-the-teams) · 2.2 [Team dashboard](#22-team-dashboard)
3. [For cleaners and technicians](#3-for-cleaners-and-technicians-partner-portal)
4. [Emails](#4-emails)
5. [Privacy and safety](#5-privacy-and-safety)
6. [For the demo](#6-for-the-demo)

---

## 1. For guests

### 1.1 Chat

**Login**
- The guest logs in with their booking number and a one-time SMS code. They only ever see their own stay.

**Conversation**
- They write in any language and Arbio answers in the same language.
- What they send shows up in the chat right away, even while Arbio is still working on a reply.
- Arbio answers from the booking and the apartment details: check-in time, Wi-Fi, house rules, how the heating works, where to park, and so on.

**When Arbio can't solve it**
- It says so honestly, opens a case for the right team and tells the guest what will happen next and when.

### 1.2 Voice mode
- The microphone button switches the chat into voice mode. The chat stays visible above it.
- Google processes the speech in the EU. Audio is never saved.

### 1.3 Kept safe
- Door and key box codes are only given out when it is really safe: during the stay, or when the guest is locked out and the lock is reported faulty. Otherwise a person decides.
- Arbio never promises money, refunds or discounts. Those always go to a person on the team.
- If a guest mentions danger, illness, children at risk or a medical problem, a person takes over immediately.

---

## 2. For the teams

### 2.1 The teams

Each team has its own page. A case always belongs to the team best placed to handle it. These are the six teams in the data (the list can be changed):

| Team | Looks after |
|---|---|
| Guest Communication | Guest messages and updates (Germany and Austria) |
| Property Management Berlin | Flats, locks, cleaning and repairs in Berlin |
| Property Management Vienna | Flats, locks, cleaning and repairs in Vienna |
| Guest Experience | Compensation, damage and reviews |
| Central Ops | Bookings across all platforms: double bookings, relocations, availability, extensions |
| FinOps | Payments and refunds |

### 2.2 Team dashboard

Each team page has these tabs:

| Tab | In short |
|---|---|
| [Cases](#cases) | The team's work: what is open, urgent or waiting for an OK |
| [Schedule](#schedule) | Calendar of arrivals, departures, jobs and shifts |
| [Occupancy](#occupancy) | Which flat is booked when |
| [Finance sheet](#finance-sheet-finops-only) | All money matters (FinOps only) |
| [Knowledge](#knowledge) | The facts Arbio may use, each with an expiry date |
| [Data](#data) | Read-only view of the team's part of the database |
| [Rules & settings](#rules--settings) | Automatic checks the team owns and can tune |

#### Cases

*Layout*
- The list and the selected case sit side by side on one screen.
- Cases are sorted by urgency and due time. Filters show **All**, **To OK** (waiting for someone's approval) and **Overdue**.

*What a case shows*
- What happened, the full conversation with the guest, who still has to do what (across teams), and every decision taken so far.
- **Brief me + draft reply** summarises the case for whoever takes it over and suggests a reply, which a person can edit and send.

*Who decides*
- Anything that involves money, safety, a reply to an email or a message to an owner waits for a person's OK.
- A case only closes when two things are true: the problem is fixed **and** the guest has been told.

*Alerts*
- If a case misses its deadline, it is escalated to the person on call.
- A sound plays when a new case arrives or something needs attention. It can be muted.

#### Schedule
- A calendar of the team's arrivals, departures, cleanings, repairs and deadlines.
- It shows who is on shift and who is on call.

#### Occupancy
- For teams that look after flats: a timeline of flats against nights, showing which flat is booked when.
- Overlapping bookings stand out at once. They also raise an alert and open a case automatically. This is a scripted check on the bookings from every platform, with no AI involved.

#### Finance sheet (FinOps only)
- One sheet with all money matters: bookings, payments, money requests and compensation, grouped by booking channel and by flat.
- It can be downloaded as a CSV file for further analysis.

#### Knowledge
- The facts Arbio uses to answer guests (apartment details, house rules, local tips). Each team maintains its own.
- Every entry has an **expiry date**. Expired entries, and entries a guest has said are wrong, are never shown to Arbio.
- Arbio can suggest new entries from conversations. A team member approves them before they count.

#### Data
- A read-only view of the parts of the database the team needs: bookings, flats, locks, cleanings, repairs and so on.
- Rows that are still open or unsettled (unpaid, unconfirmed, not done) are highlighted, each kind in its own color.

#### Rules & settings

These are the automatic checks the team owns. Each is described in plain words and has values the team can change. A change takes effect straight away. The checks are plain rules, not AI, so they always behave the same way.

*Bookings and flats*
- **Double booking check** (Central Ops): two bookings in the same flat at the same time.
- **Smart lock low battery alert** (Property Management): replace the batteries before the next guest arrives.
- **Broken equipment before a stay** (Property Management, Guest Communication): arrange a repair and tell the guest honestly.

*Talking to guests*
- **Door code change notice** (Guest Communication): draft a message to every guest affected. The new code is filled in only after a person approves it.
- **Promised guest updates** (Guest Communication): send one "we're still on it" message, then alert the responsible person instead of messaging the guest again.

*Limits for the AI*
- **Backup key release**: when Arbio may hand out the key box code.
- **AI chat hand-over**: how sure Arbio must be before it answers on its own.

*Money and deadlines*
- **Compensation approval** (Guest Experience): the amount above which Guest Experience must approve.
- **Response times**: how fast each kind of case must be picked up.

---

## 3. For cleaners and technicians (partner portal)

**Access**
- External cleaning companies and tradespeople have their own portal, with a password per company and per person.
- They see only the jobs assigned to them, with the address and the time window.
- They receive the access codes for a flat only during their job's time window.

**Working on a job**
- They can accept a job, mark it started or done, or report a problem.
- They can ask for more time, or ask to spend extra money (for example on a spare part). Extra spending waits for the team's OK.

**Linked to the team's cases**
- Teams assign jobs from the case screen. Arbiot suggests the best partner for the city and the type of work.
- When a partner marks a job done, the matching task in the team's case is ticked off too, and the other way round. Nobody has to update two places.

---

## 4. Emails

- Emails to the company are handled like chat messages, but more carefully: Arbio takes longer to think (a stronger Gemini model with extended thinking instead of the fast chat model).
- Any codes found in an email are locked away and never shown to the AI.
- Arbio never replies to an email on its own. It drafts the reply and a person approves it.

---

## 5. Privacy and safety

**What the AI sees**
- Arbio only ever sees one guest at a time. It sees no phone numbers, email addresses or codes.
- It cannot look up another guest, even if asked to.

**What the AI can do**
- It can only act through a fixed set of safe actions on the backend.
- The backend hands out codes under strict conditions, and a final filter removes any code that slips into a reply.

**What needs a person**
- Money, safety, messages to owners and closing a case always need a person.
- Whenever the sources contradict each other, or a guest says the information is wrong, the case goes to a team.

---

## 6. For the demo

| Page | What it does |
|---|---|
| **Hub** (`/`) | One page with links to everything (simulator, guest chats, team pages, partner portals) and live counts |
| **Simulator** | A simulated clock that starts on Saturday 28 November at 10:00. Step to the next event, jump 15 minutes or let it play. "What if…" buttons trigger situations, for example a guest who can't get in. Also shows the SMS outbox and can reset everything |
| **Watch demo** | A guided tour of the main situations, with snapshots of each screen. Highlights point out where privacy and safety rules are applied |
