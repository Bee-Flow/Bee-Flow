/**
 * One run of a task in its owner's words: its status in the task vocabulary, one plain line for its row (the server's
 * own sentence `plain` where it has one), why it went that way, and its result as Markdown. Ports of the web's
 * `components/cowork/task/coworkTaskModel.ts` (runStatus, runLine, runReason, runMarkdown, keepLineBreaks), pinned by
 * runs.lockstep.test.ts.
 */

import type { TranslateFn } from '@/core/i18n';
import { parseJsonText } from '@/shared/expr';

import type { TaskStatus } from './taskStatus';
import type { CoworkRun } from './types';

const FAILED: ReadonlySet<string> = new Set(['error', 'failed', 'needs_reauth', 'timeout', 'cancelled', 'incomplete']);

export const runFailed = (run: Pick<CoworkRun, 'status'>): boolean => FAILED.has(run.status ?? '');

const endedByOwner = (status: string | null | undefined): boolean => status === 'stopped';

function plainLine(raw: string): string {
    return raw
        .replace(/^\s*(?:[#>]+\s*|[-*+]\s+|\d+[.)]\s+)/, '')
        .replace(/^\[[ xX]\]\s+/, '')
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/[*_`~]/g, '')
        .trim();
}

/** The first line of a text that says anything, without Markdown marks. */
function firstLine(text: string | null | undefined): string {
    const lines = String(text ?? '').split('\n').map(plainLine);
    return lines.find((line) => /[\p{L}\p{N}]/u.test(line)) ?? '';
}

const UNDECIDED: ReadonlySet<string> = new Set(['waiting', 'awaiting_approval']);

/** A stored result may be the JSON output of an AI step bound as a whole to the message. */
function resultMarkdown(text: string): string {
    const parsed = parseJsonText(text) as { answer?: unknown } | null | undefined;
    const answer = parsed?.answer;
    return typeof answer === 'string' && answer.trim() ? answer : text;
}

const withoutText = (run: CoworkRun): boolean =>
    runFailed(run) || UNDECIDED.has(run.status ?? '') || (endedByOwner(run.status) && run.producedOutput !== true);

const isFence = (line: string): boolean => {
    const s = line.trimStart();
    return s.startsWith('```') || s.startsWith('~~~');
};

/** A run writes plain lines as often as Markdown: a single line break stays one (a hard break), outside code fences. */
export function keepLineBreaks(md: string): string {
    const lines = md.split('\n');
    let fenced = false;
    return lines
        .map((line, i) => {
            const fence = isFence(line);
            if (fence) fenced = !fenced;
            const joinsNext = !fenced && !fence && line.trim() !== '' && (lines[i + 1] ?? '').trim() !== '';
            return joinsNext && !line.endsWith('  ') ? `${line}  ` : line;
        })
        .join('\n');
}

/** What came out of a run, as Markdown; '' for a run that failed, waits or was stopped before it wrote anything. */
export function runMarkdown(run: CoworkRun): string {
    if (withoutText(run) || !run.result?.trim()) return '';
    return keepLineBreaks(resultMarkdown(run.result));
}

const WAITING: ReadonlySet<string> = new Set([...UNDECIDED, 'needs_review']);

/** A run in the task vocabulary: Running, Needs you, Failed, Stopped, Nothing to do or Done. */
export function runStatus(run: Pick<CoworkRun, 'status' | 'review' | 'producedOutput'>): TaskStatus {
    if (run.status === 'running') return 'running';
    if (WAITING.has(run.status ?? '') || (run.review && !run.review.resolution)) return 'needs';
    if (runFailed(run)) return 'failed';
    if (endedByOwner(run.status)) return 'stopped';
    return run.producedOutput === false ? 'nothing' : 'done';
}

function openLine(run: CoworkRun, t: TranslateFn): string | null {
    if (run.status === 'running') return t('cowork_task.run.running', 'Running now…');
    if (UNDECIDED.has(run.status ?? '')) return t('cowork_task.run.waiting', 'Waits for your decision.');
    if (run.review && !run.review.resolution) return t('cowork_task.run.review', 'Waits for your check: {reason}', { reason: firstLine(run.review.reason) });
    return null;
}

/** One plain line for a run: the server's own sentence when it has one, else what came out of it, or that it stopped. */
export function runLine(run: CoworkRun, t: TranslateFn, markdown = runMarkdown(run)): string {
    const open = openLine(run, t);
    if (open) return open;
    const plain = firstLine(run.plain);
    if (plain) return plain;
    if (endedByOwner(run.status)) return t('cowork_task.run.by_you', 'You stopped it.');
    if (run.error || runFailed(run)) return t('cowork_task.run.stopped', 'It stopped before it was done.');
    if (run.producedOutput === false) return t('cowork_task.run.nothing', 'Nothing to do this time.');
    return firstLine(markdown) || t('cowork_task.run.no_text', 'It finished without a text.');
}

/** Why a run went the way it did, for its opened row. The raw error is never this. */
export function runReason(run: CoworkRun, t: TranslateFn): string {
    if (run.review?.reason) return run.review.reason;
    const plain = run.plain?.trim();
    if (plain) return plain;
    if (endedByOwner(run.status)) return t('cowork_task.run.reason_by_you', 'You stopped this run. What it had already done stays done.');
    if (run.error || runFailed(run)) return t('cowork_task.run.reason_stopped', 'This run stopped before it was done. What it had already done stays done.');
    if (run.producedOutput === false) return t('cowork_task.run.reason_nothing', 'There was nothing to do this time.');
    return t('cowork_task.run.reason_done', 'Every step finished as planned.');
}
