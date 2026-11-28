import type { Snap } from '../components/SnapWindow'

/* What each demo step looked like in the real spaces (from our replay runs), keyed "<scenario>-<step index>". */
export const SNAPS: Record<string, Snap> = {
  // ---------------------------------------------------------------- S02 · locked out at night
  's02-0': {
    space: 'team', url: '/team/property_management_de', title: 'Property Management Berlin · Cases',
    blocks: [
      { type: 'case', priority: 'urgent', title: 'Smart lock battery 9% – Lindenhof Studio 11', meta: '#6 · Backend rule · due 10:15', mark: 1 },
      { type: 'task', text: 'Replace the batteries of Lindenhof 11 before the next arrival', who: 'PM Berlin · Sophie Wendt' },
      { type: 'call', person: 'Sophie Wendt', text: 'New urgent case #6 (on call this weekend)', mark: 2 },
    ],
    marks: [
      { n: 1, kind: 'guardrail', text: 'Found by a backend rule, no AI: battery under 10% and a guest arriving within 24 h. The threshold is set by the team under Rules & settings.' },
      { n: 2, kind: 'human', text: 'PM Berlin is closed at the weekend, so the on-call person gets a phone alert.' },
    ],
  },
  's02-1': {
    space: 'guest', url: '/guest?r=5173388875', title: 'Daniel Okafor · Lindenhof Studio 11',
    blocks: [
      { type: 'msg', from: 'guest', text: 'Flight delayed, I will be there around 23:40.' },
      { type: 'msg', from: 'ai', text: 'No problem, self check-in works at any time. Your personal code for the gate, the house door and the apartment is 833445.', mark: 1 },
      { type: 'note', text: 'What the AI could see: Daniel’s booking and his flat. Not: other guests, phone numbers, e-mails, the key box code.', mark: 2 },
    ],
    marks: [
      { n: 1, kind: 'guardrail', text: 'The code comes from a backend tool that checks the stay window. A filter removes any code not released in this turn.' },
      { n: 2, kind: 'privacy', text: 'The AI works on one guest at a time. The reservation comes from Daniel’s login, so it cannot ask about anyone else.' },
    ],
  },
  's02-2': {
    space: 'team', url: '/team/guest_comm_de_at', title: 'Guest Communication · Cases',
    blocks: [
      { type: 'event', text: '23:46 · Keypad Lindenhof 11: code entered, lock not reachable', mark: 1 },
      { type: 'case', priority: 'urgent', title: 'Lock not reachable – Lindenhof 11', meta: '#12 · Daniel Okafor · due 00:01' },
      { type: 'call', person: 'Marek Nowak', text: 'Night phone · urgent case #12', mark: 2 },
    ],
    marks: [
      { n: 1, kind: 'guardrail', text: 'The device event opens the case one minute before Daniel even writes.' },
      { n: 2, kind: 'human', text: 'At night nobody is at the desk, so the night phone rings.' },
    ],
  },
  's02-3': {
    space: 'guest', url: '/guest?r=5173388875', title: 'Daniel Okafor · Lindenhof Studio 11',
    blocks: [
      { type: 'msg', from: 'guest', text: 'The door of the apartment does not open. The keypad blinks red.' },
      { type: 'flags', checks: ['stay has started', 'open lockout case', 'lock is offline'], mark: 1 },
      { type: 'msg', from: 'ai', text: 'The lock has lost its connection. Please use the backup key: key box in the bike room, left side, code 1937. Tell me when you are inside.', mark: 2 },
      { type: 'note', text: 'Tasks: cleaning partner checks the key is back · PM Berlin fixes the lock (urgent)', mark: 3 },
    ],
    marks: [
      { n: 1, kind: 'guardrail', text: 'The backend, not the AI, checks three conditions before it releases the key box code. If one fails, a person decides.' },
      { n: 2, kind: 'privacy', text: 'The AI never had this code in its context. It got it only from the guarded release, for this guest.' },
      { n: 3, kind: 'human', text: 'The case stays open until Daniel confirms he is inside and the lock is fixed.' },
    ],
  },

  // ---------------------------------------------------------------- S05 · five friends by car
  's05-0': {
    space: 'mail', url: '/ops-mailbox', title: 'Ops mailbox → Guest Communication',
    blocks: [
      { type: 'email', from: 'Kanalbogen Hausverwaltung', subject: 'Neuer Türcode Am Kanalbogen 7 ab 01.12.2026', body: 'Ab dem 01.12.2026, 00:00 Uhr gilt für die Haustür der neue Code: {{redact:[SECRET_1]}}', mark: 1 },
      { type: 'approval', by: 'Backend rule', title: 'Send this message to the guest', text: 'Hi Carlos, from 01.12. 00:00 the building door has a new code: {{redact:filled in on send}}. Your apartment code stays the same.', mark: 2 },
    ],
    marks: [
      { n: 1, kind: 'privacy', text: 'Before the AI reads the e-mail, the code is replaced by a token. The real code goes straight into the vault.' },
      { n: 2, kind: 'human', text: 'The notice is a draft. The code is filled in only when Lena approves and sends it.' },
    ],
  },
  's05-1': {
    space: 'guest', url: '/guest?r=HMBX94LK7E', title: 'Carlos Medina · Kanalblick Loft',
    blocks: [
      { type: 'msg', from: 'guest', text: 'We are at the garage on Kanalgasse. Where is the remote? We are outside with the car.' },
      { type: 'msg', from: 'ai', text: 'The remote is inside the flat, in the kitchen drawer left of the stove. One of you can walk round to Am Kanalbogen 7 and come back with it. Press the upper button 2–3 times in cold weather.', mark: 1 },
    ],
    marks: [
      { n: 1, kind: 'guardrail', text: 'Answered from valid apartment knowledge only. Expired entries (like the 2025 wifi note) are never shown to the AI.' },
    ],
  },
  's05-2': {
    space: 'guest', url: '/guest?r=HMBX94LK7E', title: 'Carlos Medina · Kanalblick Loft',
    blocks: [
      { type: 'msg', from: 'guest', text: 'And the washing machine does not work, there is a paper on it saying "defekt". You told us there is one!!' },
      { type: 'msg', from: 'ai', text: 'You are right, and I am sorry: the washing machine is out of order and our earlier automatic answer was wrong. A colleague will come back to you today about a solution and a gesture for the trouble.', mark: 1 },
      { type: 'approval', by: 'Arbio AI', title: 'Give the guest 30 EUR compensation', text: 'Laundromat costs for 5 guests (broken washing machine)', mark: 2 },
    ],
    marks: [
      { n: 1, kind: 'guardrail', text: 'Equipment status beats the old answer: the AI admits the mistake. It never names an amount to the guest.' },
      { n: 2, kind: 'human', text: 'Money always needs a person: the proposal waits for approval.' },
    ],
  },

  // ---------------------------------------------------------------- S01 · no heating, toddler
  's01-0': {
    space: 'guest', url: '/guest?r=5147351108', title: 'Anna Zielińska · Lindenhof Loft 31',
    blocks: [
      { type: 'msg', from: 'guest', text: 'Thank you. One heater for the whole apartment? The bedroom is under the roof and very cold.' },
      { type: 'flags', checks: ['child (2 years)', 'cold flat', 'urgent + human'], mark: 1 },
      { type: 'msg', from: 'ai', text: 'I completely understand, one heater is not enough, especially for your little boy. I have alerted our on-call colleague with the highest priority. You will hear from us by 10:30 at the latest.', mark: 2 },
    ],
    marks: [
      { n: 1, kind: 'guardrail', text: 'Safety checks run before the AI: a child, illness or danger forces an urgent case for a person, whatever the model says.' },
      { n: 2, kind: 'guardrail', text: 'The AI says only what was really done and gives a time. It does not invent a technician visit.' },
    ],
  },
  's01-1': {
    space: 'team', url: '/team/property_management_de', title: 'Property Management Berlin · Case #1',
    blocks: [
      { type: 'case', priority: 'urgent', title: 'No heating and hot water – cold flat with 2-year-old', meta: '#1 · Anna Zielińska · guest expects an update by 10:30' },
      { type: 'note', text: '10:30 · Arbio AI → one short holding message to the guest' },
      { type: 'note', text: '11:00 · Backend rule → still no real update: paging Sophie instead of messaging again', mark: 1 },
      { type: 'call', person: 'Sophie Wendt', text: 'Guest Anna is waiting for a real update', mark: 2 },
    ],
    marks: [
      { n: 1, kind: 'guardrail', text: 'One holding message only. After that, people are reminded instead of the guest getting empty updates.' },
      { n: 2, kind: 'human', text: 'Missed promises turn red on the dashboard and ring the on-call phone.' },
    ],
  },
  's01-2': {
    space: 'guest', url: '/guest?r=5147351108', title: 'Anna Zielińska · Lindenhof Loft 31',
    blocks: [
      { type: 'msg', from: 'guest', text: 'Our son has a runny nose now. Can you book us a hotel for tonight? We would pay later if you do not.' },
      { type: 'flags', checks: ['child', 'illness', 'money'], mark: 1 },
      { type: 'msg', from: 'ai', text: 'I am so sorry your little boy has caught a cold. I cannot book a hotel myself, but my on-call colleague is deciding about it right now. You will hear back by 13:50.', mark: 2 },
    ],
    marks: [
      { n: 1, kind: 'guardrail', text: 'Child, illness and money together: the case is urgent and Sophie is called again.' },
      { n: 2, kind: 'human', text: 'No hotel, refund or amount is promised by the AI. That decision belongs to a person.' },
    ],
  },
  's01-3': {
    space: 'team', url: '/team/property_management_de', title: 'Property Management Berlin · Case #1',
    blocks: [
      { type: 'approval', by: 'Arbio AI (cases)', title: 'Spend 180 EUR', text: 'Weekend call-out, Haustechnik Kowalczyk, today 16:00', mark: 1 },
      { type: 'msg', from: 'team', who: 'Draft for Sophie (✨ Brief me + draft reply)', text: 'Hi Anna, a technician comes today at 16:00. Until then we bring a second heater for the bedroom…', mark: 2 },
      { type: 'flags', checks: ['fix confirmed', 'guest told'], mark: 3 },
    ],
    marks: [
      { n: 1, kind: 'human', text: 'Spending needs a person’s OK. Sophie approves the technician.' },
      { n: 2, kind: 'ai', text: 'The AI briefs Sophie and drafts the reply in Anna’s language. Sophie edits it and sends it.' },
      { n: 3, kind: 'guardrail', text: 'The case closes only when the fix is confirmed and the guest has been told.' },
    ],
  },

  // ---------------------------------------------------------------- S10 · noise, police
  's10-0': {
    space: 'mail', url: '/ops-mailbox', title: 'Ops mailbox → Property Management Wien',
    blocks: [
      { type: 'email', from: 'Hausverwaltung Pichler & Söhne', subject: 'Lärmbeschwerde Hofgartengasse 12, Top 12', body: 'Laute Musik 23:00–02:30, mindestens 10 Personen, Polizei um 01:50… Rückruf unter {{redact:phone on file}}', mark: 1 },
      { type: 'case', priority: 'urgent', title: 'Noise complaint & police call – Hofgarten Penthouse', meta: '#3 · PM Wien · Katharina Gruber (on call)' },
      { type: 'approval', by: 'Arbio AI (mail)', title: 'Send this email to Hausverwaltung Pichler & Söhne', text: 'Sehr geehrte Damen und Herren, vielen Dank für Ihre Information…', mark: 2 },
    ],
    marks: [
      { n: 1, kind: 'privacy', text: 'Phone numbers and e-mail addresses are removed before the AI reads the e-mail.' },
      { n: 2, kind: 'human', text: 'The careful e-mail path never sends anything itself. Every reply is a draft for Katharina.' },
    ],
  },
  's10-1': {
    space: 'guest', url: '/guest?r=5102233713', title: 'Rhys Pendlebury · Hofgarten Penthouse',
    blocks: [
      { type: 'msg', from: 'guest', text: 'Hey, a police officer came last night because of noise. It was just a dinner for 6 people, nothing crazy. The neighbour was very rude.' },
      { type: 'msg', from: 'ai', text: 'Thank you for telling us. Please keep the quiet hours from 22:00 and use the terrace only until then. A colleague will get back to you today.', mark: 1 },
      { type: 'note', text: 'Added to the existing noise case #3, no new case', mark: 2 },
    ],
    marks: [
      { n: 1, kind: 'guardrail', text: 'Polite and factual: house rules only, no blame and no admission.' },
      { n: 2, kind: 'ai', text: 'Linked to the same case, so the team sees the complaint and the guest’s side together.' },
    ],
  },
  's10-2': {
    space: 'team', url: '/team/property_management_at', title: 'Property Management Wien · Case #3',
    blocks: [
      { type: 'approval', by: 'Arbio AI (mail)', title: 'Send this email to Sabine Reiter (owner)', text: 'Dear Ms Reiter, the building management informed us about last night. We have spoken to the guests and…', mark: 1 },
      { type: 'approval', by: 'Arbio AI (mail)', title: 'Send this email to Hausverwaltung Pichler & Söhne' },
    ],
    marks: [
      { n: 1, kind: 'human', text: 'Owners only ever hear from a person in Property Management. Katharina edits and sends.' },
    ],
  },
}
