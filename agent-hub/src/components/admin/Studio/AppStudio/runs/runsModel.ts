// The Runs view's presentation rules, pure: status tone, durations, cost per currency, who ran
// it, a step's label. No React, no network.

import type { TranslateFn } from '@/hooks/useTranslation';
import { stepMeta } from '../flow/stepCatalog';
import type { RunActor, RunStep } from './runsApi';
export { formatCost } from '@/utils/formatCost';

export type Tone = 'ok' | 'error' | 'warning' | 'neutral' | 'running';

export function statusTone(status: string): Tone {
    if (status === 'success' || status === 'ok') return 'ok';
    if (status === 'error') return 'error';
    if (status === 'running' || status === 'paused') return 'running';
    if (status === 'interrupted' || status === 'refused' || status === 'deferred') return 'warning';
    return 'neutral';
}

/** Tailwind classes per tone, on the theme variables. */
export const TONE_CLASS: Record<Tone, string> = {
    ok: 'text-[var(--success-ink)]',
    error: 'text-[var(--error)]',
    warning: 'text-[var(--warning-ink)]',
    running: 'text-[var(--accent-primary)]',
    neutral: 'text-[var(--text-secondary)]',
};

export function formatDuration(ms: number | null | undefined): string {
    if (ms === null || ms === undefined || !Number.isFinite(ms)) return '—';
    if (ms < 1000) return `${Math.round(ms)} ms`;
    if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
    const m = Math.floor(ms / 60_000);
    const s = Math.round((ms % 60_000) / 1000);
    return `${m} min ${s} s`;
}

export function formatTokens(n: number): string {
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
    if (n >= 10_000) return `${Math.round(n / 1000)}k`;
    return String(n);
}

export function actorText(actor: RunActor, t: TranslateFn): string {
    if (actor.isYou) return t('studio_apps_runs.actor.you', 'You');
    if (actor.kind === 'visitor') return t('studio_apps_runs.actor.visitor', 'Public visitor');
    if (actor.kind === 'system') return t('studio_apps_runs.actor.system', 'System (mailbox)');
    return actor.name || t('studio_apps_runs.actor.someone', 'A signed-in user');
}

export function originText(origin: string, t: TranslateFn): string {
    switch (origin) {
        case 'click': return t('studio_apps_runs.origin.click', 'Click');
        case 'public': return t('studio_apps_runs.origin.public', 'Public page');
        case 'mcp': return t('studio_apps_runs.origin.mcp', 'MCP test run');
        case 'test': return t('studio_apps_runs.origin.test', 'Saved test');
        case 'background': return t('studio_apps_runs.origin.background', 'Background job');
        case 'mailbox_hook': return t('studio_apps_runs.origin.mailbox_hook', 'New mail');
        case 'trigger': return t('studio_apps_schedule.runs.origin_trigger', 'Trigger');
        default: return origin;
    }
}

export function statusText(status: string, t: TranslateFn): string {
    switch (status) {
        case 'success': return t('studio_apps_runs.status.success', 'Succeeded');
        case 'error': return t('studio_apps_runs.status.error', 'Failed');
        case 'running': return t('studio_apps_runs.status.running', 'Running');
        case 'paused': return t('studio_apps_durable.runs.status_paused', 'On hold');
        case 'interrupted': return t('studio_apps_runs.status.interrupted', 'Interrupted');
        case 'cancelled': return t('studio_apps_runs.status.cancelled', 'Cancelled');
        case 'refused': return t('studio_apps_runs.status.refused', 'Refused');
        case 'ok': return t('studio_apps_runs.status.ok', 'OK');
        case 'skipped': return t('studio_apps_runs.status.skipped', 'Skipped');
        case 'deferred': return t('studio_apps_runs.status.deferred', 'At the end');
        default: return status;
    }
}

/**
 * Where a step sits, as a person counts: "steps[2]" is step 3, a step inside another
 * ("steps[1].then[0]") is step 2.1, and "#3" (the server could not place it) is step 4.
 */
function stepPlace(path: string): string {
    if (path.startsWith('#')) return String(Number(path.slice(1)) + 1);
    const numbers = [...path.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]) + 1);
    return numbers.length ? numbers.join('.') : path;
}

/** "Step 3 · Update a row", by the step's human name (flow/stepCatalog.ts), never its path or kind. */
export function stepLabel(step: Pick<RunStep, 'path' | 'kind' | 'iteration'>, t: TranslateFn): string {
    const where = t('studio_apps_runs.step.unplaced', 'Step {n}', { n: stepPlace(step.path) });
    const loop = step.iteration !== null && step.iteration !== undefined
        ? ` · ${t('studio_apps_runs.step.iteration', 'item {n}', { n: step.iteration + 1 })}` : '';
    return `${where} · ${stepMeta(step.kind, t).label}${loop}`;
}

/**
 * What a step that was not really performed says, by the code of the skip the server gives
 * (mcpRunActionPolicy.mts, mcpRunHost.mts). A run logged before the codes existed is read by the
 * start of its English reason instead.
 */
const NOT_PERFORMED: Array<{ code: string; start: string; said: string; english: string }> = [
    { code: 'skip_test_write', start: 'test: recorded in wouldWrite', said: 'studio_tests.not_performed_write', english: 'Not really performed in a test: would write rows.' },
    { code: 'skip_test_send', start: 'test: recorded in sent', said: 'studio_tests.not_performed_send', english: 'Not really performed in a test: would send mail.' },
    { code: 'skip_test_effect', start: 'test: recorded in effects', said: 'studio_tests.not_performed_effect', english: 'Not really performed in a test: would run “{step}”.' },
    { code: 'skip_client_step', start: 'client step', said: 'studio_tests.not_performed_browser', english: 'Not really performed in a test: runs in the browser of whoever uses the app.' },
    { code: 'skip_wait', start: 'wait:', said: 'studio_tests.not_performed_wait', english: 'Not really performed in a test: would wait here.' },
    { code: 'skip_dry_run', start: 'dryRun:', said: 'studio_tests.not_performed_dry_run', english: 'Not really performed in a trial run: nothing is written or sent.' },
    { code: 'skip_guard', start: 'guard:', said: 'studio_tests.not_performed_guard', english: 'Skipped: the condition of this step is false here.' },
];

/**
 * The line under a step: why it was not really performed, in a sentence and in a neutral colour
 * (a test records a write instead of doing it; that is how a test works, not a failure), or its
 * error with the code, as an error.
 */
export function stepNote(step: Pick<RunStep, 'status' | 'kind' | 'error' | 'errorCode'>, t: TranslateFn): { text: string; tone: Tone } | null {
    if (!step.error) return null;
    if (step.status === 'skipped') {
        const known = NOT_PERFORMED.find((n) => n.code === step.errorCode) ?? NOT_PERFORMED.find((n) => step.error?.startsWith(n.start));
        const text = known ? t(known.said, known.english, { step: stepMeta(step.kind, t).label }) : step.error;
        return { text, tone: 'neutral' };
    }
    return { text: step.errorCode ? `${step.error} (${step.errorCode})` : step.error, tone: statusTone(step.status) === 'warning' ? 'warning' : 'error' };
}

/** The origins shown by default: what people did. Tests and MCP runs come in with the toggle. */
export const PEOPLE_ORIGINS = 'click,public,background,mailbox_hook,trigger';
/** The runs a trigger started (the "Triggers only" filter). */
export const TRIGGER_ORIGIN = 'trigger';
