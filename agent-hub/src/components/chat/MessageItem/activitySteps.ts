/**
 * A message's tool calls as the steps ./activityModel.ts reasons about: each call's row (its words, how it ended)
 * with the facts of the call (the file, the app, the effect and web sources the server sent with it). One reading
 * for the step line above the answer and the source chips under it.
 */
import type { SkillSummary } from '@/hooks/useChatEngine/types';
import type { TranslateFn } from '@/hooks/useTranslation';
import {
    problemsOf, settleSteps, stepKindOf, webSourcesOf, type ActivityStep, type Problems, type StepEffect, type StepStatus, type WebSource,
} from './activityModel';
import { appOfTool, describeChatTool, resultFor, stepFileName, visibleToolHistory, type ToolEntry } from './chatToolCallDisplay';
import { isPlainObject, say, str } from './stepText';

type DescribedRow = ReturnType<typeof describeChatTool>;

interface StepsMessage {
    isStreaming?: boolean;
    toolHistory?: unknown;
    toolResults?: unknown;
}

interface StepsOptions {
    t?: TranslateFn | null;
    sessionSkills?: SkillSummary[];
    english?: boolean;
}

const EFFECTS = new Set<unknown>(['reads', 'writes', 'sends']);

function isWebAddress(url: string): boolean {
    const lower = url.toLowerCase();
    return lower.startsWith('https://') || lower.startsWith('http://');
}

/** The web sources a stored or live row carries, shape-checked: they are drawn as links. */
export function sourcesOfEntry(entry: ToolEntry): WebSource[] {
    const list = Array.isArray(entry.sources) ? entry.sources : [];
    const out: WebSource[] = [];
    for (const item of list) {
        if (!isPlainObject(item)) continue;
        const url = str(item.url);
        if (url && isWebAddress(url)) out.push({ title: str(item.title) ?? '', url });
    }
    return out;
}

/** The file a step made, read or changed: the one it names, else (for a file it made) the one it answered or was asked for. */
function fileOf(entry: ToolEntry, result: unknown, row: DescribedRow): string | null {
    const named = stepFileName(entry, result);
    if (named) return named;
    if (stepKindOf({ name: entry.name ?? '', app: null, effect: null }) !== 'make-file') return null;
    const answered = isPlainObject(result) ? str(result.filename) : null;
    const document = isPlainObject(entry.document) ? str(entry.document.title) : null;
    return answered || document || row.detail || null;
}

export interface MessageSteps {
    entries: ToolEntry[];
    results: unknown[];
    rows: DescribedRow[];
    steps: ActivityStep[];
    streaming: boolean;
}

/** A row announced while the model wrote its call, in a turn that has ended: the call never ran, so there is no step. */
const neverRan = (entry: ToolEntry, streaming: boolean): boolean => entry.status === 'preparing' && !streaming;

export function messageSteps(msg: StepsMessage | null | undefined, { t = null, sessionSkills = [], english = true }: StepsOptions = {}): MessageSteps {
    const streaming = !!msg?.isStreaming;
    const all = visibleToolHistory(msg);
    const kept = all.map((entry, index) => ({ entry, index })).filter(({ entry }) => !neverRan(entry, streaming));
    const entries = kept.map(k => k.entry);
    const results = kept.map(k => resultFor(msg, k.index));
    const rows = entries.map((entry, i) => describeChatTool(entry, { t, sessionSkills, result: results[i], streaming, english }));
    const steps = entries.map((entry, i): ActivityStep => ({
        name: entry.name ?? '',
        status: entry.status === 'preparing' && streaming ? 'preparing' : rows[i].status,
        title: rows[i].title,
        detail: rows[i].detail,
        error: rows[i].error,
        file: fileOf(entry, results[i], rows[i]),
        app: appOfTool(entry.name),
        effect: EFFECTS.has(entry.effect) ? entry.effect as StepEffect : null,
        sources: sourcesOfEntry(entry),
    }));
    return { entries, results, rows, steps, streaming };
}

/** A step as the list shows it: described, then weighed by what its failure means (retrying, a detour). */
export type Row = Omit<DescribedRow, 'status'> & { status: StepStatus };

export interface SettledActivity {
    entries: ToolEntry[];
    results: unknown[];
    rows: Row[];
    steps: ActivityStep[];
    statuses: StepStatus[];
    problems: Problems;
    streaming: boolean;
}

const resultCount = (count: number, t: TranslateFn | null): string => (count === 1
    ? say(t, 'chat_steps.results_one', '1 result')
    : say(t, 'chat_steps.results_other', '{count} results', { count }));

/**
 * A message's steps as the step list shows them, live above the answer and after it inside "How I got this answer":
 * each row weighed by what its failure means for the answer (made good later, still being worked around, a look-up
 * the answer did not need, a change that was not made), and the problems that leaves.
 */
export function settledActivity(msg: StepsMessage | null | undefined, options: StepsOptions = {}): SettledActivity {
    const t = options.t ?? null;
    const { entries, results, rows: described, steps, streaming } = messageSteps(msg, options);
    const { statuses, recovered } = settleSteps(steps, streaming);
    const rows = described.map((r, i): Row => {
        const status = statuses[i];
        if (recovered.has(i)) return { ...r, status: 'done', error: null, outcome: say(t, 'chat_file_steps.after_retry', 'after a second try') };
        if (status === 'retrying') return { ...r, status, outcome: say(t, 'chat_steps.retrying', 'trying another way') };
        if (status === 'detour') return { ...r, status, outcome: say(t, 'chat_steps.detour', 'Tried another way') };
        if (status === 'done' && stepKindOf(steps[i]) === 'search' && steps[i].sources.length > 0) return { ...r, status, outcome: resultCount(steps[i].sources.length, t) };
        return { ...r, status };
    });
    return { entries, results, rows, steps, statuses, problems: problemsOf(steps, statuses, t), streaming };
}

/** The web pages behind a finished answer, the ones its text links to first. */
export function messageWebSources(msg: StepsMessage | null | undefined, answer: string): { cited: WebSource[]; others: WebSource[] } {
    const { steps, streaming } = messageSteps(msg);
    return webSourcesOf(steps, settleSteps(steps, streaming).statuses, answer);
}
