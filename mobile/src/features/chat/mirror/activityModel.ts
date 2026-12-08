// GENERATED from agent-hub/src/components/chat/MessageItem/activityModel.ts by scripts/gen-shared-mirror.mjs — do not edit
/**
 * What an answer's steps add up to, for the one line the chat shows of them.
 *
 * While the turn runs that line says what is happening NOW (`currentStep`); after it, what was done in a sentence
 * ("Searched the web · 6 sources · read 2 files · changed Budget.xlsx", `summaryClauses`) instead of a count of tool
 * calls. Behind the line the steps fold by what they were about (`groupSteps`: six reads of one file are one row),
 * and a step that failed is weighed by what it means for the answer (`settleSteps`): a failed look-up the assistant
 * got around is a detour, a change that was not made is a problem.
 *
 * WHAT A STEP DID IS NEVER GUESSED. The kind of a built-in step is fixed by its tool; for an app's tool it is the
 * effect the server sends with the step (core/tools/stepFacts.mts). A tool with neither is "another step": it is
 * counted, never called a read or a change.
 *
 * Pure, so the rules are tested without a DOM and the phone can run the same file.
 */
import type { TranslateFn } from '@/core/i18n';
import { recoveredSteps } from './stepRecovery';
import { say } from './stepText';
import { startCapital } from './toolDetail';

export type StepKind = 'search' | 'read-web' | 'read-file' | 'change-file' | 'make-file' | 'image' | 'read-app' | 'write-app' | 'other';
export type StepEffect = 'reads' | 'writes' | 'sends';
export type StepStatus = 'preparing' | 'running' | 'interrupted' | 'failed' | 'empty' | 'done' | 'steered' | 'retrying' | 'detour';

export interface WebSource { title: string; url: string }

/** One step as the model reads it: its row's words, and the facts of the call. */
export interface ActivityStep {
    name: string;
    status: StepStatus;
    title: string;
    detail: string;
    /** Why it failed, in the reader's words; null when it did not, or no reason is known. */
    error: string | null;
    /** The file the step worked on, as the person knows it; null when it names none. */
    file: string | null;
    /** The app an integration tool belongs to ("Nextcloud Calendar"); null for a built-in tool. */
    app: string | null;
    effect: StepEffect | null;
    sources: WebSource[];
}

/** The built-in steps whose kind is their tool. Anything else gets its kind from the server's effect, or none. */
const BUILTIN_KIND: Record<string, StepKind> = {
    agent_search: 'search', serper_search: 'search', google_search: 'search',
    read_url: 'read-web', web_screenshot: 'read-web',
    read_file: 'read-file', read_attachment: 'read-file', view_image: 'read-file', office_inspect: 'read-file',
    view_file_pages: 'read-file', extract_file_images: 'read-file',
    office_edit: 'change-file', undo_file_change: 'change-file',
    create_word_document: 'make-file', create_spreadsheet: 'make-file', create_presentation: 'make-file', create_document: 'make-file',
    generate_image: 'image',
};

export function stepKindOf(step: Pick<ActivityStep, 'name' | 'app' | 'effect'>): StepKind {
    const builtin = Object.hasOwn(BUILTIN_KIND, step.name) ? BUILTIN_KIND[step.name] : undefined;
    if (builtin) return builtin;
    if (!step.app || !step.effect) return 'other';
    return step.effect === 'reads' ? 'read-app' : 'write-app';
}

/** The kinds that only look: a failure of one changes nothing, and the assistant can go around it. */
const LOOKS = new Set<StepKind>(['search', 'read-web', 'read-file', 'read-app']);
/** The kinds that make or change something the person asked for. */
const CHANGES = new Set<StepKind>(['change-file', 'make-file', 'image', 'write-app']);

const lower = (text: string | null): string | null => (text ? text.toLowerCase() : null);

/**
 * Each step's status as the reader should meet it.
 *   - A failure a later step made good (same tool, or same file) reads as done.
 *   - While the turn runs a failure is not final: the assistant may still go around it (`retrying`).
 *   - After the turn, a failed look-up is a `detour`: the answer came anyway. A failed change, and a failed step
 *     whose effect is unknown, stay `failed`.
 * `recovered` holds the indexes of the first rule, for the row's "after a second try".
 */
export function settleSteps(steps: readonly ActivityStep[], streaming: boolean): { statuses: StepStatus[]; recovered: Set<number> } {
    const recovered = recoveredSteps(steps.map(s => s.name), steps.map(s => s.status), steps.map(s => lower(s.file)));
    const statuses = steps.map((step, i): StepStatus => {
        if (step.status !== 'failed') return step.status;
        if (recovered.has(i)) return 'done';
        if (streaming) return 'retrying';
        return LOOKS.has(stepKindOf(step)) ? 'detour' : 'failed';
    });
    return { statuses, recovered };
}

/** A finished step that did its job (or found nothing): what the summary and the folds count. */
const went = (status: StepStatus | undefined): boolean => status === 'done' || status === 'empty';

export interface Problems {
    /** Changes that were not made: the failed steps that write, make or send. */
    changes: number;
    /** Failed steps whose effect is unknown. */
    others: number;
    /** One line per problem, in words: "Could not change Budget.xlsx". */
    lines: string[];
    /** A search was tried and none worked: the answer did not come from the web. Said calmly, not as a warning. */
    noSearch: boolean;
}

export function problemsOf(steps: readonly ActivityStep[], statuses: readonly StepStatus[], t: TranslateFn | null): Problems {
    const out: Problems = { changes: 0, others: 0, lines: [], noSearch: false };
    let searched = false;
    let searchWorked = false;
    steps.forEach((step, i) => {
        const kind = stepKindOf(step);
        if (kind === 'search') {
            searched = true;
            if (went(statuses[i])) searchWorked = true;
        }
        if (statuses[i] !== 'failed') return;
        if (CHANGES.has(kind)) {
            out.changes += 1;
            if (kind === 'change-file' && step.file) out.lines.push(say(t, 'chat_steps.problem.change', 'Could not change {name}', { name: step.file }));
            else out.lines.push(step.error || step.title);
        } else {
            out.others += 1;
            out.lines.push(step.error || step.title);
        }
    });
    out.noSearch = searched && !searchWorked;
    out.lines = [...new Set(out.lines)];
    return out;
}

/** The header's words for the problems: "1 change not made", "2 steps did not work". Empty when there are none. */
export function problemLabels(problems: Problems, t: TranslateFn | null): string[] {
    const labels: string[] = [];
    if (problems.changes === 1) labels.push(say(t, 'chat_steps.problem.changes_one', '1 change not made'));
    else if (problems.changes > 1) labels.push(say(t, 'chat_steps.problem.changes_other', '{count} changes not made', { count: problems.changes }));
    if (problems.others === 1) labels.push(say(t, 'chat_steps.problem.steps_one', '1 step did not work'));
    else if (problems.others > 1) labels.push(say(t, 'chat_steps.problem.steps_other', '{count} steps did not work', { count: problems.others }));
    return labels;
}

/** The host of a web address without "www.", or the address itself when it is none. */
export function hostOf(url: string): string {
    try {
        const host = new URL(url).hostname;
        return host.startsWith('www.') ? host.slice(4) : host;
    } catch {
        return url;
    }
}

const sameAddress = (url: string): string => (url.endsWith('/') ? url.slice(0, -1) : url);

/**
 * The web pages the answer's steps listed or opened, one per address, in the order they were met. `cited` are the
 * ones the answer links to itself; when it links to none, nothing is called cited and all of them are `others`.
 */
export function webSourcesOf(steps: readonly ActivityStep[], statuses: readonly StepStatus[], answer: string): { cited: WebSource[]; others: WebSource[] } {
    const seen = new Map<string, WebSource>();
    steps.forEach((step, i) => {
        if (!went(statuses[i])) return;
        for (const source of step.sources) {
            const key = sameAddress(source.url);
            const known = seen.get(key);
            // A page read by its address has no title yet; a search that listed it does.
            if (!known || (!known.title && source.title)) seen.set(key, known ? { ...known, title: source.title } : source);
        }
    });
    const cited: WebSource[] = [];
    const others: WebSource[] = [];
    for (const [key, source] of seen) (answer.includes(key) ? cited : others).push(source);
    return { cited, others };
}

/** What a step was about, for counting distinct things: the app, the website, the file. */
function objectOf(step: ActivityStep, kind: StepKind): string | null {
    if (kind === 'read-app' || kind === 'write-app') return step.app;
    if (kind !== 'read-web') return step.file;
    const address = step.sources[0]?.url || step.detail;
    return address ? hostOf(address) : null;
}

/** How many clauses the sentence holds before the rest is "and n other steps". */
const MAX_CLAUSES = 5;

interface Tally { order: string[]; counts: Map<string, number> }
const tally = (): Tally => ({ order: [], counts: new Map() });
function add(into: Tally, key: string): void {
    if (!into.counts.has(key)) into.order.push(key);
    into.counts.set(key, (into.counts.get(key) ?? 0) + 1);
}

/**
 * What was done, as the clauses of one sentence, most telling first: searched, read, looked in an app, changed, made.
 * Only steps that did their job are in it; a detour and a failure are not. The first clause starts with a capital,
 * the next ones do not (the sentences are written that way), unless one starts with a file's name.
 */
export function summaryClauses(steps: readonly ActivityStep[], statuses: readonly StepStatus[], t: TranslateFn | null, sourceCount = 0): string[] {
    const by: Record<StepKind, Tally> = {
        'search': tally(), 'read-web': tally(), 'read-file': tally(), 'change-file': tally(), 'make-file': tally(),
        'image': tally(), 'read-app': tally(), 'write-app': tally(), 'other': tally(),
    };
    let rest = 0;
    steps.forEach((step, i) => {
        if (!went(statuses[i])) return;
        const kind = stepKindOf(step);
        const object = objectOf(step, kind);
        if (kind === 'other' || ((kind === 'read-file' || kind === 'change-file') && !object)) { rest += 1; return; }
        add(by[kind], object || '');
    });

    const clauses: string[] = [];
    const named = (kind: StepKind, one: [string, string], many: [string, string], plain: [string, string]) => {
        const { order } = by[kind];
        if (order.length === 0) return;
        if (order.length === 1 && order[0]) clauses.push(say(t, one[0], one[1], { name: order[0] }));
        else if (order.length === 1) clauses.push(say(t, plain[0], plain[1]));
        else clauses.push(say(t, many[0], many[1], { count: order.length }));
    };
    if (by.search.order.length > 0) {
        clauses.push(say(t, 'chat_steps.sum.searched', 'searched the web'));
        if (sourceCount === 1) clauses.push(say(t, 'chat_steps.sum.sources_one', '1 source'));
        else if (sourceCount > 1) clauses.push(say(t, 'chat_steps.sum.sources_other', '{count} sources', { count: sourceCount }));
    }
    named('read-web', ['chat_steps.sum.read_site', 'read {name}'], ['chat_steps.sum.read_sites', 'read {count} websites'], ['chat_steps.sum.read_page', 'read a web page']);
    named('read-file', ['chat_steps.sum.read_file', 'read {name}'], ['chat_steps.sum.read_files', 'read {count} files'], ['chat_steps.sum.read_file', 'read {name}']);
    for (const app of by['read-app'].order) clauses.push(say(t, 'chat_steps.sum.looked_app', 'looked in {app}', { app }));
    named('change-file', ['chat_steps.sum.changed_file', 'changed {name}'], ['chat_steps.sum.changed_files', 'changed {count} files'], ['chat_steps.sum.changed_file', 'changed {name}']);
    named('make-file', ['chat_steps.sum.made_file', 'made {name}'], ['chat_steps.sum.made_files', 'made {count} files'], ['chat_steps.sum.made_a_file', 'made a file']);
    const images = [...by.image.counts.values()].reduce((sum, n) => sum + n, 0);
    if (images === 1) clauses.push(say(t, 'chat_steps.sum.made_image', 'made an image'));
    else if (images > 1) clauses.push(say(t, 'chat_steps.sum.made_images', 'made {count} images', { count: images }));
    for (const app of by['write-app'].order) clauses.push(say(t, 'chat_steps.sum.worked_app', 'worked in {app}', { app }));

    const kept = clauses.slice(0, MAX_CLAUSES);
    // What the sentence has no words for is counted, so no step goes unsaid.
    rest += clauses.length - kept.length;
    if (kept.length === 0) {
        const count = steps.filter((_, i) => went(statuses[i])).length;
        if (count === 0) return [];
        return [count === 1 ? say(t, 'chat_steps.count_one', '1 step') : say(t, 'chat_steps.count_other', '{count} steps', { count })];
    }
    if (rest === 1) kept.push(say(t, 'chat_steps.sum.other_one', 'and 1 other step'));
    else if (rest > 1) kept.push(say(t, 'chat_steps.sum.other_other', 'and {count} other steps', { count: rest }));
    return kept.map((clause, i) => (i === 0 ? startCapital(clause) : clause));
}

export type StepGroup = { kind: 'one'; index: number } | { kind: 'many'; id: string; title: string; indices: number[] };

/** A group smaller than this keeps its rows. */
const MIN_GROUP = 2;

/** The sentence of a folded group of image steps (the steps' own sentences count images, not times). */
const IMAGE_RUNS: Record<string, [key: string, fallback: string]> = {
    crop_image: ['chat_gallery.step_cropped_many', 'Cropped {count} images'],
    generate_image: ['chat_gallery.step_made_images', 'Made {count} images'],
};

function groupKeyOf(step: ActivityStep): string {
    const kind = stepKindOf(step);
    if ((kind === 'read-file' || kind === 'change-file') && step.file) return `${kind}|${step.file.toLowerCase()}`;
    return `tool|${step.name}`;
}

function groupTitleOf(first: ActivityStep, count: number, t: TranslateFn | null): string {
    const run = Object.hasOwn(IMAGE_RUNS, first.name) ? IMAGE_RUNS[first.name] : undefined;
    if (run) return say(t, run[0], run[1], { count });
    const kind = stepKindOf(first);
    let title = first.title;
    if (kind === 'read-file' && first.file) title = startCapital(say(t, 'chat_steps.sum.read_file', 'read {name}', { name: first.file }));
    else if (kind === 'change-file' && first.file) title = startCapital(say(t, 'chat_steps.sum.changed_file', 'changed {name}', { name: first.file }));
    return say(t, 'chat_steps.group_times', '{title} · {count} times', { title, count });
}

/**
 * The steps as the opened list shows them: the ones about the same thing (the same file read or changed, the same
 * tool) fold to one row that opens to its steps, at the place of the first. Only steps that did their job fold: a
 * running, failed or steered step keeps its own row.
 */
export function groupSteps(steps: readonly ActivityStep[], statuses: readonly StepStatus[], t: TranslateFn | null): StepGroup[] {
    const members = new Map<string, number[]>();
    steps.forEach((step, i) => {
        if (statuses[i] !== 'done') return;
        const key = groupKeyOf(step);
        members.set(key, [...(members.get(key) ?? []), i]);
    });
    const out: StepGroup[] = [];
    const placed = new Set<string>();
    steps.forEach((step, i) => {
        const key = groupKeyOf(step);
        const indices = statuses[i] === 'done' ? members.get(key) ?? [] : [];
        if (indices.length < MIN_GROUP) { out.push({ kind: 'one', index: i }); return; }
        if (placed.has(key)) return;
        placed.add(key);
        out.push({ kind: 'many', id: key, title: groupTitleOf(step, indices.length, t), indices });
    });
    return out;
}

/** What the live line says: the step going on now, and which step of the turn that is. Null between steps. */
export function currentStep(steps: readonly ActivityStep[]): { index: number; step: ActivityStep } | null {
    for (let i = steps.length - 1; i >= 0; i--) {
        const step = steps[i];
        if (step && (step.status === 'running' || step.status === 'preparing')) return { index: i, step };
    }
    return null;
}
