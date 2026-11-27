/**
 * agentCallResult.mts: what an agent hears back after it started an automation.
 *
 * The runner returns the run row whether the run finished, failed, paused for
 * an approval or was refused before step 1 (core/automationRunner). The agent
 * gets a small, status-aware answer built from that row, so it can tell the
 * person in one sentence what happened and, on a failure, what to do next:
 *
 *   { status: 'done',    outcome, result, tellUser }
 *   { status: 'failed',  reason, code, nextStep, connect?, tellUser }
 *   { status: 'waiting', waitingFor, tellUser }
 *
 * `connect` names the app the person has to connect first ({ provider }); the
 * chat renders it as one Connect button. Everything here is read off fields the
 * run list already shows to the people involved (summary, outcome text, error
 * class), never the raw error column.
 */

const LABELS: Record<string, string> = { google: 'Google', microsoft: 'Microsoft 365 (Outlook)', nextcloud: 'Nextcloud', withings: 'Withings' };
const CONNECTABLE = new Set(['google', 'microsoft', 'nextcloud', 'withings']);
const MAX_REASON = 400;

const TELL_DONE = 'Tell the person in one sentence what was done.';
const TELL_FAILED = 'Tell the person in one sentence that it did not work, why, and the next step.';
const TELL_WAITING = 'Tell the person in one sentence that it has started and what it is waiting for.';

export interface RunRowLike {
    status?: string | null;
    summary?: string | null;
    errorClass?: string | null;
    outcome?: { code?: string; text?: string | null } | null;
    lastOutput?: unknown;
    refusal?: { provider?: string | null } | null;
}

export type AgentCallResult =
    | { status: 'done'; outcome: string; result: unknown; tellUser: string }
    | { status: 'failed'; reason: string; code: string | null; nextStep: string; connect?: { provider: string }; tellUser: string; error: string }
    | { status: 'waiting'; waitingFor: string; tellUser: string };

function clip(s: string): string {
    const one = s.replace(/\s+/g, ' ').trim();
    return one.length > MAX_REASON ? `${one.slice(0, MAX_REASON - 1)}…` : one;
}

/** The failure in the run list's own words, without the "Failed: " the list puts in front. */
function reasonOf(row: RunRowLike): string {
    const summary = typeof row.summary === 'string' ? row.summary : '';
    const text = summary.startsWith('Failed: ') ? summary.slice('Failed: '.length) : summary;
    if (text.trim()) return clip(text);
    const outcome = row.outcome && typeof row.outcome.text === 'string' ? row.outcome.text : '';
    return outcome.trim() ? clip(outcome) : 'The automation stopped before it was done.';
}

/** One thing the person can do next, by the run's error class. */
export function nextStepFor(code: string | null, provider: string | null): string {
    if (code === 'caller_not_connected' && provider) {
        return `Connect ${LABELS[provider] || provider} with the Connect button in this chat, then ask again.`;
    }
    if (code === 'caller_not_connected') return 'Ask the owner of the automation to give you access to the connection it uses.';
    if (code === 'caller_notice_required') return 'Ask again in the chat and approve the confirmation card.';
    if (code === 'caller_identity_unavailable') return 'Try again in a moment.';
    if (code === 'automation_forbidden' || code === 'agent_not_allowed') return 'Ask the owner of the automation for access.';
    if (code === 'automation_inactive') return 'Ask the owner of the automation to switch it on.';
    if (code === 'confirmation_required') return 'Ask again in the chat, where you can approve it.';
    return 'Try again later, or tell the owner of the automation what you asked for.';
}

/** A failure as the agent reads it. `error` stays for callers that look for it. */
export function failedResult(reason: string, code: string | null, provider: string | null = null): AgentCallResult {
    const connect = code === 'caller_not_connected' && provider && CONNECTABLE.has(provider) ? { connect: { provider } } : {};
    const text = clip(reason || 'The automation did not start.');
    return { status: 'failed', reason: text, code, nextStep: nextStepFor(code, provider), ...connect, tellUser: TELL_FAILED, error: text };
}

function outcomeText(row: RunRowLike): string | null {
    const text = row.outcome && typeof row.outcome.text === 'string' ? row.outcome.text.trim() : '';
    return text || null;
}

function waitingResult(row: RunRowLike): AgentCallResult {
    if (row.status === 'awaiting_confirm') {
        return { status: 'waiting', waitingFor: 'The owner has to confirm the first real run of this automation.', tellUser: TELL_WAITING };
    }
    const fallback = row.status === 'awaiting_approval' ? 'Waiting for approval' : 'Still running';
    return { status: 'waiting', waitingFor: clip(outcomeText(row) || fallback), tellUser: TELL_WAITING };
}

/** The run row `executeAutomation` returned, as the answer the agent reads. */
export function agentCallResultOf(row: RunRowLike | null | undefined): AgentCallResult {
    if (!row || typeof row !== 'object') return failedResult('The automation did not start.', null);
    if (row.status === 'success') {
        return { status: 'done', outcome: outcomeText(row) || 'Finished', result: row.lastOutput ?? null, tellUser: TELL_DONE };
    }
    if (row.status === 'cancelled') return failedResult('The run was stopped before it was done.', row.errorClass || null);
    if (row.status === 'error') {
        const provider = row.refusal && typeof row.refusal.provider === 'string' ? row.refusal.provider : null;
        return failedResult(reasonOf(row), row.errorClass || null, provider);
    }
    return waitingResult(row);
}
