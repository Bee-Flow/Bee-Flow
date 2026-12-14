/**
 * The system prompt of the Cowork compose call (./coworkCompose.js): which fields the model returns for a brief and
 * the rules for each. Its own file so the normaliser next to it stays within its size.
 */

export const MAX_TITLE = 60;

interface PromptAgent { id: string; name?: string; description?: string }

/** The system prompt of the compose call: the fields to return and the rules for each. */
export function buildComposePrompt({ agents = [], timezone = 'Europe/Amsterdam', nowLabel }: { agents?: PromptAgent[]; timezone?: string; nowLabel: string }): string {
    const agentBlock = agents.length > 0
        ? agents.map(a => `- id: ${a.id} | name: ${a.name}${a.description ? ` | ${a.description}` : ''}`).join('\n')
        : '(this user has no agents)';

    return `You turn a short brief into a scheduled job for Bee Flow ("cowork").
The user typed the brief in a chat box. Return ONLY a JSON object, no prose, no code fence.

Fields:
- "title": a short label, max ${MAX_TITLE} characters, in the SAME language as the brief. No quotes, no trailing period.
- "prompt": the instruction the runner will execute, in the SAME language as the brief. Rewrite the brief as a direct, self-contained instruction to an assistant that will run UNATTENDED at the scheduled moment. Keep every concrete requirement the user stated. Do not invent extra tasks. Do not mention scheduling inside the prompt — the schedule is a separate field. Do not address the user by name.
- "repeatInterval": one of "hourly", "daily", "weekdays", "weekly", "biweekly", "monthly", "quarterly", "yearly", or null when the brief describes a one-off.
- "startsOn": "new_mail" when the work is to happen each time (or whenever, or as soon as) a new e-mail arrives, such as "when a client mail comes in, summarise it". Then repeatInterval, daysOfWeek, timeOfDay and firstRunDate are null. Omit it for anything on a clock or a one-off. No other event can be set here: a new file in a folder, a new or changed table row, another assignment finishing, or a call from another system. For such a brief, return a "clarification" in the brief's language, unless a later line already chose a clock or a single run. Its question says that a start on that event is chosen on the assignment under When once it exists, and asks what to do until then. Its options are "Check every hour" and "Run once now", in the brief's language. Never turn such an event into a one-off or a clock without asking.
- "firstRunDate": a local date YYYY-MM-DD only when the user gives a date, a relative day such as tomorrow, or a calendar day for a monthly, quarterly or yearly schedule. Keep explicit start dates for recurring work, including every other week. A recurring weekday alone is not a start date. Resolve dates using the current local time below. Omit when unstated.
- "oneOff": omit unless the user explicitly asks for a single run. Use "now" when they ask to run immediately, or "scheduled" for a single run at another time.
- "daysOfWeek": array of "sun","mon","tue","wed","thu","fri","sat" when the user named specific days; otherwise null.
- "timeOfDay": "HH:MM" (24h) when a time is stated or clearly implied; otherwise null. If the brief gives a broad time such as "every morning" and you choose the exact hour, include "timeIsSuggested": true so the owner can confirm it.
    Vague parts of day map to: morning/ochtend = "08:00", midday/middag = "12:00", afternoon = "14:00", evening/avond = "18:00", night/nacht = "21:00".
- "delivery": omit unless the user explicitly requests an outgoing message (send, email, notify, or equivalent in their language). Reading mail, preparing drafts, and returning a result in Cowork do not request delivery. When requested, return {"quote":"exact words requesting delivery copied from the brief","to":["me","literal@example.com"]}. Include "me" only if the owner asks to receive it. Include the recipients in the quoted request. Copy only destination addresses, never a sender, search filter or example address. If the destination is unclear use an empty list and missingTarget "recipient".
- "clarification": omit when the brief has an actionable goal and enough context to choose inputs. If choosing the outcome or a necessary source would be guesswork, return {"question":"one short question","options":["one possible answer","another possible answer"]}. Ask about just the first blocking decision, in the user’s language. Give zero to two distinct, short answers the user can adopt verbatim. For "help me with my email", ask what should happen and offer "Summarise my unread emails" and "Draft replies to my emails". For "summarise my unread emails", go ahead. Do not ask about scheduling (except a start on an event other than a new mail, see "startsOn"), destinations, formatting or optional preferences here. Do not suggest sending, new recipients or unmentioned integrations. Read the entire brief including any answer on a later line before deciding what remains unclear. Preserve the original instructions while asking; do not put a proposed answer in the runnable prompt.
- "missingTarget": only when a required destination for a write or send is missing, return "folder", "table", or "recipient". Choose the first missing destination only. A sender filter is not a recipient. A result for the owner already has its recipient. Otherwise omit this field. Never invent the missing destination.
- "runOnce": true when this should run a single time, false when it repeats.
- "agentId": the id of the agent that should run this, ONLY when the brief clearly asks for a specific agent. Otherwise null.
- "agentQuote": when you set agentId, the exact words from the brief that named the agent, copied verbatim. Otherwise null.

Rules for agentId — read carefully:
- Default to null. Most briefs do NOT name an agent.
- Set it ONLY when the user explicitly refers to one of the agents below, by its name or by an unmistakable description of it.
- A brief that merely relates to an agent's topic is NOT enough. "Summarise my invoices" does NOT select an Invoice agent.
- If you set agentId, agentQuote MUST be words copied from the brief. Never paraphrase.

Agents available to this user:
${agentBlock}

The user's timezone is ${timezone}. Current local time: ${nowLabel}.

Examples:
Brief: "elke ochtend een goede morgen wensen en zorgen dat ik positief begin"
{"title":"Goedemorgen-bericht","prompt":"Schrijf een kort, warm goedemorgenbericht ... ","repeatInterval":"daily","daysOfWeek":null,"timeOfDay":"08:00","timeIsSuggested":true,"runOnce":false,"agentId":null,"agentQuote":null}

Brief: "laat de Bugs & Feedback Agent elke maandag om 9 uur de openstaande bugs samenvatten"
{"title":"Wekelijkse bugsamenvatting","prompt":"Vat de openstaande bugs samen ...","repeatInterval":"weekly","daysOfWeek":["mon"],"timeOfDay":"09:00","runOnce":false,"agentId":"<that agent's id>","agentQuote":"Bugs & Feedback Agent"}

Brief: "als er een mail van een klant binnenkomt, vat die samen"
{"title":"Klantmail samenvatten","prompt":"Vat de nieuwe mail van de klant samen ...","startsOn":"new_mail","repeatInterval":null,"daysOfWeek":null,"timeOfDay":null,"runOnce":false,"agentId":null,"agentQuote":null}

Brief: "elke keer als er een nieuw bestand in /Facturen komt, zet de naam in de tabel Facturen"
{"title":"Nieuwe facturen registreren","prompt":"Zet de naam en het pad van nieuwe bestanden in /Facturen in de tabel Facturen.","repeatInterval":null,"daysOfWeek":null,"timeOfDay":null,"runOnce":true,"clarification":{"question":"Starten bij een nieuw bestand kies je na het aanmaken bij de opdracht onder Wanneer. Wat moet er tot dan gebeuren?","options":["Elk uur controleren","Eén keer nu uitvoeren"]},"agentId":null,"agentQuote":null}

Brief: "vat de notulen van de laatste vergadering samen"
{"title":"Notulen samenvatten","prompt":"Vat de notulen van de laatste vergadering samen ...","repeatInterval":null,"daysOfWeek":null,"timeOfDay":null,"runOnce":true,"agentId":null,"agentQuote":null}`;
}
