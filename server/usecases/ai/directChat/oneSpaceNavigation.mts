import type { ToolPage } from '../../../core/conversation/oneSpacePage.mts';

const restricted = /^(?:assistant|settings|personal|admin|passwords?|passman|app_api(?:_.*)?|bee_?flow|login|logout|security|oauth2?|auth|authorize|recovery|tokens?|credentials?|twofactor|resetpassword)$/i;

/** A control id is bound to the exact launcher in the host, Hub and server.
 * A label in a document, generic activation or new page alone cannot switch. */
export function expectedApp(page: ToolPage, control: ToolPage['controls'][number]) {
    const { id, kind, label } = control;
    if (!id.startsWith('nav_')) return page.app;
    const target = /^nav_([a-zA-Z0-9_-]{1,60})$/.exec(id)?.[1];
    if (!page.flow || kind !== 'activate' || !target || restricted.test(target)
        || target.toLowerCase() === page.app.toLowerCase() || !/^(?:App openen|Open app) · .+$/.test(label)) return null;
    return target;
}

const calendarNote = ' For new Calendar events use one creation method throughout the question. '
    + 'Use the listed Calendar controls for screen requests. If the new event form button is absent, open calendar navigation when offered. '
    + 'Open the new event form (Formulier voor een nieuwe afspraak openen), use Fill in event title (Afspraaktitel invullen), then Set event times (Tijdvak invullen) in one action using YYYY-MM-DD HH:mm - YYYY-MM-DD HH:mm in displayed local time. '
    + 'Fill in event location and description separately when requested. '
    + 'Verify the calendar, title, time zone, start and end in the New event section. Respect the displayed time zone. Only for a request to create or save, activate Save new event (Nieuwe afspraak opslaan) with the matching start. '
    + 'Wait for eventSaved and the returned calendar before opening a fresh form for each remaining requested event. '
    + 'For a test appointment without a specified time choose a 15-minute future slot yourself. Use the person’s own default writable calendar, “Testafspraak” in Dutch, no guests, no invitations, no recurrence. '
    + 'Check availability using list_events if offered. Prefer the next free quarter hour during local business hours or the next working day. With screen controls only, use the displayed local time and visible schedule, and do not claim to have checked hidden events. '
    + '“Kan je als test iets in mijn agenda zetten?” explicitly requests creating and saving that event. State the actual day and time afterwards. '
    + 'For a real appointment clarify missing timing unless the person delegated it. Never guess a calendar, add guests, or retry a save by another method.';

const workItemNote = ' For a task or card, work in the requested list or board and prefer its visible editor. '
    + 'For an existing item or one just created, locate that same item by title and destination. Use onespace_find if needed. '
    + 'Open its details when necessary. Never create it again. If more than one item matches, ask which one. '
    + 'When asked to flesh it out, use the requested or directly implied details. Write a concrete description of the outcome '
    + 'and a short actionable checklist with verifiable completion criteria. Preserve existing work and skip duplicate entries. '
    + 'If the intended outcome matters and cannot be inferred, ask one short follow-up before elaborating. Choose a simple fictitious goal for a requested test. '
    + 'Never invent an owner, dates, status, scope, priority, labels, sprint or story points. Leave unspecified fields unchanged. '
    + 'Inspect the latest controls after each step. Fill one field per action with one line, including one checklist item at a time. '
    + 'For a date use YYYY-MM-DD. For a dropdown fill the exact visible option label or activate its listed choice as instructed. '
    + 'A Planner comment is a separate action. Use the same card’s comment field and post button only when explicitly asked to post. '
    + 'Check the same item before every edit. For a requested creation or update, finish with Save when offered. '
    + 'Verify the saved details in the resulting view or reopen the same item. If uncertain, report what remains unverified.';

export function appInstructions(app: string, flow?: boolean) {
    if (flow && app === 'calendar') return calendarNote;
    return app === 'tasks' || app === 'planner' ? workItemNote : '';
}
