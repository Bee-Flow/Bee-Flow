// What the Sources tab shows of a source and a run, apart from the rendering: the state word, the
// pill of a run, its rows and its duration, and what went wrong as a sentence. No request here
// (warehouseQueries.ts fetches).

import type { DataRun, Freshness, RunProblem, SourceOrigin, SourceView, TrialReject } from '@/api/studioWarehouse';

type T = (key: string, fallback: string, vars?: Record<string, string | number>) => string;
type Pill = 'running' | 'waiting' | 'done' | 'failed' | 'paused' | 'draft';

/**
 * The state of a source as one sentence: on whose behalf it loads, or why it waits. A source paused
 * by an install asks for a confirmation only while it waits for one (Confirm is then its button);
 * once confirmed it reads like every other paused source, whose button is Resume.
 */
export function sourceStateText(s: SourceView, t: T): string {
    if (s.paused && s.pausedReason === 'installed' && s.block === 'unconfirmed') return t('studio_warehouse.state.installed', 'Paused after install: confirm it to load');
    if (s.block === 'unconfirmed') return t('studio_warehouse.state.unconfirmed', 'Waits for your confirmation');
    if (s.block === 'paused') return t('studio_warehouse.state.paused', 'Paused: loads nothing until you resume it');
    return t('studio_warehouse.state.confirmed', 'Loads on your behalf');
}

/**
 * Which buttons a source offers: Confirm while it waits for a confirmation (that also lets a source
 * paused on install load), Resume while its owner paused it, else Load now and Pause.
 */
export function sourceActions(s: SourceView): { confirm: boolean; resume: boolean; run: boolean; pause: boolean } {
    return { confirm: s.block === 'unconfirmed', resume: s.block === 'paused', run: s.block === null, pause: s.block === null };
}

export function scheduleText(s: Pick<SourceView, 'everyMinutes'> & { kind?: string }, t: T): string {
    if (s.kind === 'push') return t('studio_warehouse.schedule.push', 'Within seconds of being sent');
    return s.everyMinutes ? t('studio_warehouse.schedule.every', 'Every {n} min', { n: s.everyMinutes }) : t('studio_warehouse.schedule.manual', 'Only when you load it');
}

/** The kind of a source in plain words. */
export function kindText(kind: string, t: T): string {
    if (kind === 'rest') return t('studio_warehouse.wizard.kind.rest', 'Web address');
    if (kind === 'integration_tool') return t('studio_warehouse.wizard.kind.integration', 'Integration');
    if (kind === 'file') return t('studio_warehouse.wizard.kind.file', 'File');
    if (kind === 'database') return t('studio_warehouse.wizard.kind.database', 'Database');
    if (kind === 'push') return t('studio_warehouse.wizard.kind.push', 'Sent to you');
    return kind;
}

const TYPE_WORDS: Record<string, string> = { text: 'Text', number: 'Number', date: 'Date', datetime: 'Date and time', bool: 'Yes or no', json: 'Structured data' };

/** The type of a column in plain words. */
export function typeText(type: string, t: T): string {
    return Object.hasOwn(TYPE_WORDS, type) ? t(`studio_warehouse.type.${type}`, TYPE_WORDS[type]) : type;
}

const KIND_WORDS: Record<string, string> = {
    name: 'name', email: 'e-mail address', phone: 'phone number', address: 'address', id_number: 'identity number',
    financial: 'bank or payment details', birth: 'date of birth', health: 'health data', online_id: 'online identifier',
    supplier: 'supplier contact', personal: 'personal data', subject: 'marked by you', unchecked: 'not checked',
};

/** The kind of personal data a column holds, in plain words ("e-mail address", never "email"). */
export function personalKindText(kind: string, t: T): string {
    return Object.hasOwn(KIND_WORDS, kind) ? t(`studio_warehouse.kind.${kind}`, KIND_WORDS[kind]) : t('studio_warehouse.kind.personal', KIND_WORDS.personal);
}

/** The way a column writes its dates, with an example. */
export function dateOrderText(order: string, t: T): string {
    if (order === 'dmy') return t('studio_warehouse.format.dmy', 'Day first (31-12-2026)');
    if (order === 'mdy') return t('studio_warehouse.format.mdy', 'Month first (12/31/2026)');
    return t('studio_warehouse.format.ymd', 'Year first (2026-12-31)');
}

/** The decimal sign of a column, with an example. */
export function decimalText(sign: string, t: T): string {
    return sign === ',' ? t('studio_warehouse.format.comma', 'Decimal comma (1.234,56)') : t('studio_warehouse.format.point', 'Decimal point (1,234.56)');
}

/** What each load does, in one sentence. */
export function strategyNoteText(strategy: string, t: T): string {
    if (strategy === 'incremental') return t('studio_warehouse.strategy.incremental_note', 'Each load reads only the rows whose change column went up since the last load, and updates or adds them.');
    if (strategy === 'append') return t('studio_warehouse.strategy.append_note', 'Each load adds the rows it has not seen before and leaves the rows already loaded as they are.');
    return t('studio_warehouse.strategy.full_note', 'Each load reads every row again and updates the table to match.');
}

/** Where a source reads, as label/value rows: the host, the saved connection, the integration and action, the file. */
export function originRows(o: SourceOrigin | undefined, t: T): Array<[string, string]> {
    if (!o) return [];
    const rows: Array<[string, string | null]> = [
        [t('studio_warehouse.panel.origin.host', 'Address'), o.host],
        [t('studio_warehouse.panel.origin.connection', 'Signs in with'), o.connection],
        [t('studio_warehouse.panel.origin.integration', 'Integration'), o.integration],
        [t('studio_warehouse.panel.origin.tool', 'Action'), o.tool],
        [t('studio_warehouse.panel.origin.file', 'File'), o.file],
        [t('studio_warehouse.panel.origin.database', 'Table or view'), o.database ?? null],
    ];
    return rows.filter((r): r is [string, string] => Boolean(r[1]));
}

export function strategyText(strategy: string, t: T): string {
    if (strategy === 'push') return t('studio_warehouse.strategy.push', 'The other system sends the rows');
    if (strategy === 'incremental') return t('studio_warehouse.strategy.incremental', 'Only what changed');
    if (strategy === 'append') return t('studio_warehouse.strategy.append', 'Only add new rows');
    return t('studio_warehouse.strategy.full', 'Everything again');
}

const PILLS: Record<string, Pill> = { queued: 'paused', running: 'running', done: 'done', failed: 'failed', cancelled: 'draft' };
const WORDS: Record<string, [string, string]> = {
    queued: ['studio_warehouse.run.status.queued', 'Waiting'],
    running: ['studio_warehouse.run.status.running', 'Loading'],
    done: ['studio_warehouse.run.status.done', 'Done'],
    failed: ['studio_warehouse.run.status.failed', 'Failed'],
    cancelled: ['studio_warehouse.run.status.cancelled', 'Cancelled'],
};

/** The pill of a run: its colour and its word. */
/** A load can complete while leaving out rows. Surface that distinction in both the list and the map. */
export function hasRunWarning(run: DataRun | null): boolean {
    return run?.status === 'done' && (run.errorCode === 'check_warned' || (run.kind === 'load' && (run.rejected > 0 || run.truncated)));
}

export function runPill(run: DataRun, t: T): { status: Pill; label: string } {
    if (hasRunWarning(run)) return { status: 'waiting', label: t('studio_workspace.runWarning', 'With warnings') };
    const [key, english] = WORDS[run.status] || [`studio_warehouse.run.status.${run.status}`, run.status];
    return { status: PILLS[run.status] || 'draft', label: t(key, english) };
}

export function runRowsText(run: DataRun, t: T): string {
    return t('studio_warehouse.runs.rows', '{read} read · {inserted} new · {updated} changed · {rejected} refused', {
        read: run.rowsIn, inserted: run.inserted, updated: run.updated, rejected: run.rejected,
    });
}

const UNKNOWN = 'Something went wrong during this load. Load it again; if it keeps failing, open the details and share them with your administrator.';

/** What went wrong, in the reader's language: the server's key and values, its English as the fallback. */
export function problemText(problem: RunProblem, t: T): string {
    return t(problem.key, problem.text || UNKNOWN, problem.values);
}

/**
 * What a run says happened: its problem as a sentence, or that it stopped at its page limit. Never a
 * bare code; a failed run whose problem the server did not name says that something went wrong.
 */
export function runOutcomeText(run: DataRun, t: T): string {
    if (run.problem) return problemText(run.problem, t);
    if (run.status === 'failed' && (run.errorCode || run.error)) return t('studio_warehouse.problem.unknown', UNKNOWN);
    return run.truncated ? t('studio_warehouse.runs.truncated', 'Stopped at the page limit; the next load goes on from there') : '';
}

/** A refused request as the screen shows it: a sentence, and the server's own text for "Details" (null when there is none to add). */
export type Refusal = { text: string; details: string | null };

/**
 * A refused request in plain words: the problem the server named (a read the source refused, a gate,
 * a source still in use), with the server's own text under Details; else "That did not work" with that text.
 */
export function refusalOf(e: unknown, t: T): Refusal {
    if ((e as { status?: number } | null)?.status === 429) return {
        text: t('studio_workspace.warehouse_busy', 'Too many requests. Wait a minute and try again. Your choices are still here.'), details: null,
    };
    const code = (e as { body?: { code?: string } } | null)?.body?.code;
    if (code === 'conflict' || code === 'review_outdated') return { text: t('studio_workspace.modelChanged', 'The data model changed. Review the current version and try again.'), details: null };
    if (code === 'invalid_check') return { text: t('studio_workspace.checkInvalid', 'Check the columns, values and expression in this rule.'), details: null };
    if (code === 'check_unavailable') return { text: t('studio_workspace.checkUnavailable', 'Check the rule or refresh the table before testing it.'), details: null };
    const problem = (e as { body?: { details?: { problem?: RunProblem } } } | null)?.body?.details?.problem;
    const own = ownMessage(e);
    if (problem && typeof problem.key === 'string') return { text: problemText(problem, t), details: own || null };
    return { text: t('studio_warehouse.error', 'That did not work: {message}', { message: refusalReason(e, t) }), details: null };
}

/** The server's own message of a refused request, without a bare "HTTP 422". */
function ownMessage(e: unknown): string {
    const raw = (e as { message?: unknown } | null)?.message;
    return typeof raw === 'string' && raw.trim() !== '' && !raw.startsWith('HTTP ') ? raw : '';
}

/** Why a request was refused: the server's message and the reasons a refused save lists; never empty. */
export function refusalReason(e: unknown, t: T): string {
    const errors = (e as { body?: { details?: { errors?: unknown } } } | null)?.body?.details?.errors;
    const reasons = (Array.isArray(errors) ? errors : []).filter((x): x is string => typeof x === 'string' && x.trim() !== '');
    return [...new Set([ownMessage(e), ...reasons.slice(0, 3)].filter(Boolean))].join('; ')
        || t('studio_warehouse.error_unknown', 'the server gave no reason');
}

/** The sentence of a refused request alone, for a toast. */
export function refusalText(e: unknown, t: T): string {
    return refusalOf(e, t).text;
}

/** A reason rows of a test load would be refused, in the reader's language: "amount: not a number (3×)". */
export function rejectText(r: TrialReject, t: T): string {
    const reason = r.code ? t(`studio_warehouse.reject.${r.code}`, r.reason) : r.reason;
    return t('studio_warehouse.wizard.reject', '{field}: {reason} ({count}×)', { field: r.field, reason, count: r.count });
}

/** A duration as people read it: 850 ms, 12 s, 3 min 5 s, 2 h 4 min; empty while it has none. */
export function durationText(ms: number | null): string {
    if (ms === null || !Number.isFinite(ms)) return '';
    if (ms < 1000) return `${Math.round(ms)} ms`;
    const s = Math.round(ms / 1000);
    if (s < 60) return `${s} s`;
    const m = Math.floor(s / 60);
    if (m < 60) return `${m} min ${s % 60} s`;
    return `${Math.floor(m / 60)} h ${m % 60} min`;
}

/**
 * How far behind its source a table is, in words that never call a polled table live: "4 min behind", and against the
 * goal "inside the goal of 5 min" or "behind the goal of 5 min". A push source is the only one that is nearly live.
 * Null while nothing is known yet.
 */
export function freshnessText(f: Freshness | undefined, t: T): string | null {
    if (!f || f.lagSeconds === null) return f && f.state === 'unknown' ? t('studio_warehouse.fresh.unknown', 'Not loaded yet') : null;
    const behind = t('studio_warehouse.fresh.behind', '{n} min behind', { n: Math.max(1, Math.ceil(f.lagSeconds / 60)) });
    if (f.state === 'fresh') return `${behind} · ${t('studio_warehouse.fresh.inside', 'inside the goal of {n} min', { n: f.targetMinutes ?? 0 })}`;
    if (f.state === 'late') return `${behind} · ${t('studio_warehouse.fresh.late', 'behind the goal of {n} min', { n: f.targetMinutes ?? 0 })}`;
    return behind;
}

/** A manually loaded file with no freshness goal is a snapshot, not an overdue job. */
export function freshnessOfSource(s: SourceView, t: T): string | null {
    if (s.kind !== 'file' || s.freshness?.targetMinutes) return freshnessText(s.freshness, t);
    if (s.lastRun?.status !== 'done' || !s.lastRun.endedAt) return null;
    const at = new Date(s.lastRun.endedAt);
    if (!Number.isFinite(at.getTime())) return null;
    return t('studio_workspace.fileSnapshot', 'Loaded {time}', { time: at.toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' }) });
}
