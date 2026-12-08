/**
 * browseAskTwice.mts: in direct chat the browser starts on the second ask of a turn.
 *
 * browse_web drives a real browser: 30 to 120 seconds, where a web search or read_url answers in a few. A model that
 * reaches for it first makes the person wait for something the search results usually hold. So the first browse_web
 * call of a turn starts nothing: the model reads a short note (./toolExec.js returns it as an ordinary tool result,
 * not a failure) and decides again. When it asks again in a later round, the browser runs.
 *
 * The browser starts at once when the person plainly wants a page opened or the light route already failed:
 *   - the person's message holds a web address (`http://`, `https://`, `www.`);
 *   - a read_url call earlier in this turn failed, or answered that the page needs the browser;
 *   - the turn already got the note.
 *
 * The state is per turn (routes/ai/directChat/turnState.js `browseAsk`) and reaches the gate through the tool context.
 * Agent chat does not use this: an agent's browser task is the work it was given.
 *
 *   BROWSE_WEB_ASK_TWICE   1 (default) = as above; 0 = the browser starts on the first call
 */

import { envInt } from '../../../utils/envNumber.mts';

const BROWSE_WEB_TOOL = 'browse_web';
const READ_URL_TOOL = 'read_url';

export const BROWSER_NOT_STARTED_NOTE = 'The browser was not started: it takes 30 to 120 seconds. Answer from the search results, or read the page '
    + 'with read_url. If the task really needs a browser (clicking, signing in, a form, or a page read_url cannot read), call browse_web again '
    + 'and it will run.';

/** What one turn remembers: the round it is in, the round that got the note, and whether read_url let it down. */
export interface BrowseAsk { round: number; notedRound: number | null; readFailed: boolean }

export function newBrowseAsk(): BrowseAsk {
    return { round: 0, notedRound: null, readFailed: false };
}

export function askTwiceEnabled(): boolean {
    return envInt('BROWSE_WEB_ASK_TWICE', 1, { min: 0 }) !== 0;
}

/** Whether the person's message holds a web address. Plain string checks: this is request text. */
export function namesWebAddress(message: unknown): boolean {
    if (typeof message !== 'string') return false;
    const text = message.toLowerCase();
    return text.includes('http://') || text.includes('https://') || text.includes('www.');
}

interface GateCtx {
    browseAsk?: BrowseAsk | null;
    userMessage?: () => unknown;
    send: (event: string, data: Record<string, unknown>) => void;
}

export interface HeldBrowserMessage {
    _toolResult: { started: false; note: string; [key: string]: unknown };
    _toolName: string;
    role: 'tool';
    tool_call_id: string | undefined;
    content: string;
}

/**
 * The result of a browse_web call that starts no browser, or null when the call may run.
 * It sends no step: the row of the call the model was writing is taken away, so the answer shows no browser step.
 */
export function holdBrowser(toolCall: { id?: string }, toolName: string | undefined, ctx: GateCtx): HeldBrowserMessage | null {
    const state = ctx.browseAsk;
    if (toolName !== BROWSE_WEB_TOOL || !state || !askTwiceEnabled()) return null;
    const askedInEarlierRound = state.notedRound !== null && state.notedRound < state.round;
    if (askedInEarlierRound || state.readFailed || namesWebAddress(ctx.userMessage?.())) return null;
    state.notedRound = state.round;
    ctx.send('tool_pending_clear', { name: toolName });
    const result = { started: false as const, note: BROWSER_NOT_STARTED_NOTE };
    return { _toolResult: result, _toolName: toolName, role: 'tool', tool_call_id: toolCall.id, content: JSON.stringify(result) };
}

/** A read_url result that is an error, or that itself points at the browser. */
function readLetDown(result: unknown): boolean {
    let answer = result;
    if (typeof result === 'string') {
        try { answer = JSON.parse(result); } catch { return false; }
    }
    if (!answer || typeof answer !== 'object') return false;
    const { error, note } = answer as { error?: unknown; note?: unknown };
    return !!error || (typeof note === 'string' && note.includes(BROWSE_WEB_TOOL));
}

/** A round's tool calls have all answered: the next browse_web call is a later ask, and a failed page read is kept. */
export function roundEnded(state: BrowseAsk | null | undefined, results: ReadonlyArray<{ _toolName?: string; _toolResult?: unknown }>): void {
    if (!state) return;
    state.round += 1;
    if (results.some((r) => r._toolName === READ_URL_TOOL && readLetDown(r._toolResult))) state.readFailed = true;
}
