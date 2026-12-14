// GENERATED from agent-hub/src/components/cowork/task/coworkRunModel.ts by scripts/gen-shared-mirror.mjs — do not edit
/**
 * One run of a task in its owner's words: its status in the task vocabulary (../coworkTaskStatus.ts), one plain line
 * for its row (the server's own sentence `plain` where it has one), why it went that way, and its result as Markdown.
 * A run's raw error is never part of that line. Pure: no fetching, no React.
 */
import { parseJsonText } from '@/shared/expr';
import { endedByOwner } from './coworkState';
import type { TaskStatus } from './coworkTaskStatus';
import type { CoworkRun } from '@/features/cowork/model/webTypes';
import type { TranslateFn } from '@/core/i18n';

const FAILED: ReadonlySet<string> = new Set(['error', 'failed', 'needs_reauth', 'timeout', 'cancelled', 'incomplete']);

export const runFailed = (run: Pick<CoworkRun, 'status'>): boolean => FAILED.has(run.status);

/** One line of Markdown as plain words: without the marks of a heading, a list, a checkbox, emphasis or a link. */
function plainLine(raw: string): string {
    return raw.replace(/^\s*(?:[#>]+\s*|[-*+]\s+|\d+[.)]\s+)/, '').replace(/^\[[ xX]\]\s+/, '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`~]/g, '').trim();
}

/** The first line of a text that says anything, without Markdown marks. */
function firstLine(text: string | null | undefined): string {
    const lines = String(text ?? '').split('\n').map(plainLine);
    return lines.find((line) => /[\p{L}\p{N}]/u.test(line)) ?? '';
}

/** It stopped for a decision before something is sent or done, and goes on once that is made. */
const UNDECIDED: ReadonlySet<string> = new Set(['waiting', 'awaiting_approval']);

/** A stored result may be the JSON output of an AI step bound as a whole to the message. */
function resultMarkdown(text: string): string {
    const parsed: unknown = parseJsonText(text);
    const answer = parsed && typeof parsed === 'object' ? (parsed as { answer?: unknown }).answer : undefined;
    return typeof answer === 'string' && answer.trim() ? answer : text;
}

/** A run as it is read; `ofOther`: by a colleague it is shared with, who neither decides nor stops anything of it. */
export type ReadRun = CoworkRun & { ofOther?: boolean };

/** It left no text of its own: it failed, it waits for a decision, or it was ended before it wrote anything. What stands there is what the server says about it. */
const withoutText = (run: CoworkRun): boolean =>
    runFailed(run) || UNDECIDED.has(run.status) || (endedByOwner(run.status) && run.producedOutput !== true);

/** A run writes plain lines as often as Markdown: a single line break stays one (a hard break), outside code fences. */
const isFence = (line: string): boolean => { const s = line.trimStart(); return s.startsWith('```') || s.startsWith('~~~'); };

export function keepLineBreaks(md: string): string {
    const lines = md.split('\n');
    let fenced = false;
    return lines.map((line, i) => {
        const fence = isFence(line);
        if (fence) fenced = !fenced;
        const joinsNext = !fenced && !fence && line.trim() !== '' && (lines[i + 1] ?? '').trim() !== '';
        return joinsNext && !line.endsWith('  ') ? `${line}  ` : line;
    }).join('\n');
}

export function runMarkdown(run: CoworkRun): string {
    if (withoutText(run) || !run.result?.trim()) return '';
    return keepLineBreaks(resultMarkdown(run.result));
}

const WAITING: ReadonlySet<string> = new Set([...UNDECIDED, 'needs_review']);

/** A run in the one status vocabulary (../coworkTaskStatus.ts): Running, Needs you, Failed, Stopped, Nothing to do or Done. */
export function runStatus(run: Pick<CoworkRun, 'status' | 'review' | 'producedOutput' | 'outcome'>): TaskStatus {
    if (run.status === 'running') return 'running';
    if (WAITING.has(run.status) || (run.review && !run.review.resolution)) return 'needs';
    if (runFailed(run)) return 'failed';
    if (endedByOwner(run.status)) return 'stopped';
    return run.outcome?.kind === 'nothing_to_do' || run.producedOutput === false ? 'nothing' : 'done';
}

/** A run that is still open, in a line; null for one that is over. */
function openLine(run: ReadRun, t: TranslateFn): string | null {
    if (run.status === 'running') return t('cowork_task.run.running', 'Running now…');
    if (run.ofOther && runStatus(run) === 'needs') return t('cowork_task.run.waits_owner', 'Waits for a decision.');
    if (UNDECIDED.has(run.status)) return t('cowork_task.run.waiting', 'Waits for your decision.');
    if (run.review && !run.review.resolution) return t('cowork_task.run.review', 'Waits for your check: {reason}', { reason: firstLine(run.review.reason) });
    return null;
}

/** One plain line for a run: the server's own sentence when it has one, else what came out of it, or that it stopped. */
export function runLine(run: ReadRun, t: TranslateFn, markdown = runMarkdown(run)): string {
    const open = openLine(run, t);
    if (open) return open;
    const plain = firstLine(run.plain);
    if (plain) return plain;
    if (endedByOwner(run.status)) return run.ofOther ? t('cowork_task.run.by_owner', 'Its owner stopped it.') : t('cowork_task.run.by_you', 'You stopped it.');
    if (run.error || runFailed(run)) return t('cowork_task.run.stopped', 'It stopped before it was done.');
    if (runStatus(run) === 'nothing') return t('cowork_task.run.nothing', 'Nothing to do this time.');
    return firstLine(markdown) || t('cowork_task.run.no_text', 'It finished without a text.');
}

/**
 * Why a run went the way it did, for its opened row: the review's reason where there is one, else the server's plain
 * sentence, else a general one. Its raw error goes under "Technical details" (./CoworkTaskRuns.tsx), never here.
 */
export function runReason(run: ReadRun, t: TranslateFn): string {
    if (run.ofOther && (endedByOwner(run.status) || runStatus(run) === 'needs')) return runLine(run, t);
    if (run.review?.reason) return run.review.reason;
    const plain = run.plain?.trim();
    if (plain) return plain;
    if (endedByOwner(run.status)) return t('cowork_task.run.reason_by_you', 'You stopped this run. What it had already done stays done.');
    if (run.error || runFailed(run)) return t('cowork_task.run.reason_stopped', 'This run stopped before it was done. What it had already done stays done.');
    if (runStatus(run) === 'nothing') return t('cowork_task.run.reason_nothing', 'There was nothing to do this time.');
    return t('cowork_task.run.reason_done', 'Every step finished as planned.');
}
