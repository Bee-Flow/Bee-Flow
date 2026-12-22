/**
 * App Studio Builder: what one turn leaves in the saved conversation besides its words, so the chat
 * reads the same after a reload as while the turn ran.
 *
 *   recordStep(turn, event)              keep a compact copy of a `tool_call` event the turn sent
 *   assistantEntry(parts, turn, start, def)  the assistant line of the snapshot: the reply, its steps
 *                                        (the "Built" rows), what it changed ("What changed") and,
 *                                        in the Data area, its receipt (./turnReceipt.mts)
 *   joinReply(parts)                     the rounds of one reply, each its own paragraph
 *
 * Before, the snapshot kept only the reply's text, glued round to round ("…the component code.The
 * schema build failed…"), and a reload lost every step row and the "What changed" card.
 *
 * Bounded: at most MAX_STEPS steps, each without the call's result and with arguments only when
 * they are short; at most MAX_IDS ids per list of changes. The store trims a snapshot over its
 * size from the head, whole turns at a time.
 */

import { sameJsonValue } from '../../../shared/format/sameJsonValue.mjs';
import { designAreas, type DesignArea } from '../../../shared/appDefinition/designChanges.mts';
import { menuChange } from '../../../shared/appDefinition/menuAppearance.mts';
import { cleanReceipt, type TurnReceipt } from './turnReceipt.mts';
import { testOutcome, type TurnTestRun } from './testReport.mts';

type Obj = Record<string, unknown>;

/** `errorSaid`: `error` is a sentence written for the person (buildTools.js), so a reloaded chat shows it as it was. */
export type SavedStep = { name: string; ok: boolean; summary: string; corrected?: true; discarded?: true; added?: Obj[]; error?: string; errorSaid?: true; arguments?: string };
export type TurnChanges = { added: string[]; changed: string[]; areas?: DesignArea[]; menu?: ReturnType<typeof menuChange> };
/** Model-only usage and input estimates retained under the reply. No prompt,
 * cache key, model response payload or cost estimate is saved here. */
export type TurnMeasurements = {
    contextWindow?: ReturnType<typeof import('./contextWindow.mts').fitRequest>['info'];
    modelUsage?: import('./studioUsage.mts').ModelUsage;
};
type StepTurn = TurnMeasurements & { canCorrect?: true; steps?: SavedStep[]; receipt?: TurnReceipt | null; testRun?: TurnTestRun | null; mutatingToolCalls?: number };

export const MAX_STEPS = 60;
export const MAX_IDS = 40;
const MAX_ADDED = 20;
const MAX_ARGS = 400;

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, max: number): string => String(v ?? '').slice(0, max);

/** Keep a compact copy of one `tool_call` event on the turn. */
export function recordStep(turn: StepTurn, event: Obj): void {
    const steps = turn.steps ?? (turn.steps = []);
    if (steps.length >= MAX_STEPS) return;
    const step: SavedStep = { name: text(event.name, 80), ok: event.ok !== false, summary: text(event.summary, 200) };
    if (Array.isArray(event.added) && event.added.length) {
        step.added = event.added.filter(isObject).slice(0, MAX_ADDED).map((a) => ({ id: a.id ?? null, type: a.type ?? null, label: typeof a.label === 'string' ? a.label.slice(0, 120) : null }));
    }
    if (typeof event.error === 'string' && event.error) step.error = event.error.slice(0, 300);
    if (step.error && event.errorSaid === true) step.errorSaid = true;
    // Source fragments and temporary repair ids belong to the live turn only.
    if (!step.name.startsWith('app_code_') && typeof event.arguments === 'string' && event.arguments.length <= MAX_ARGS) step.arguments = event.arguments;
    steps.push(step);
}

/** The text of a reply written over several rounds: a round that does not end in a space starts a new paragraph. */
export function joinReply(parts: readonly string[]): string {
    let out = '';
    for (const part of parts) {
        if (!part) continue;
        const glue = out && out.trimEnd().length === out.length && part.trimStart().length === part.length;
        out += glue ? `\n\n${part}` : part;
    }
    return out;
}

/** id -> its own shape (without what it holds), for every screen, section, component and action. */
function shapes(def: unknown): Map<string, unknown> {
    const out = new Map<string, unknown>();
    const own = (node: Obj, nested: string) => {
        const { [nested]: _skip, ...rest } = node;
        return rest;
    };
    const walk = (nodes: unknown): void => {
        for (const n of Array.isArray(nodes) ? nodes.filter(isObject) : []) {
            if (typeof n.id === 'string') out.set(n.id, own(n, 'children'));
            walk(n.children);
        }
    };
    const d = isObject(def) ? def : {};
    for (const screen of Array.isArray(d.screens) ? d.screens.filter(isObject) : []) {
        if (typeof screen.id === 'string') out.set(screen.id, own(screen, 'sections'));
        for (const section of Array.isArray(screen.sections) ? screen.sections.filter(isObject) : []) {
            if (typeof section.id === 'string') out.set(section.id, own(section, 'children'));
            walk(section.children);
        }
    }
    for (const [id, action] of Object.entries(isObject(d.actions) ? d.actions : {})) out.set(id, action);
    return out;
}

/**
 * What a turn added and changed, by id, between the definition it started from (its JSON) and the
 * one it ended with: the same shallow reading as the editor's own diff (chat/draftDiff.ts), so a
 * container is not "changed" because something inside it was.
 */
export function turnChanges(startJson: string, def: unknown): TurnChanges {
    let before: unknown = null;
    try { before = JSON.parse(startJson); } catch { before = null; }
    const was = shapes(before);
    const added: string[] = [];
    const changed: string[] = [];
    for (const [id, shape] of shapes(def)) {
        if (!was.has(id)) added.push(id);
        else if (!sameJsonValue(was.get(id), shape)) changed.push(id);
    }
    const menu = menuChange(before, def);
    const areas = designAreas(before, def);
    return { added: added.slice(0, MAX_IDS), changed: changed.slice(0, MAX_IDS), ...(menu ? { menu } : {}), ...(areas.length ? { areas } : {}) };
}

/**
 * The steps within MAX_STEP_BYTES: first without their arguments, then the latest that fit. Every
 * assistant line keeps its steps (./turnLoop.js keptHistory), and the store trims the whole snapshot
 * at 64 KB from the head, so one long turn must not push the conversation out.
 */
export const MAX_STEP_BYTES = 8_000;
function withinBytes(steps: SavedStep[]): SavedStep[] {
    const size = (list: SavedStep[]): number => JSON.stringify(list).length;
    if (size(steps) <= MAX_STEP_BYTES) return steps;
    const bare = steps.map(({ arguments: _args, ...rest }) => rest);
    let from = 0;
    while (from < bare.length && size(bare.slice(from)) > MAX_STEP_BYTES) from += 1;
    return bare.slice(from);
}

function visibleChanges(startJson: string, def: unknown) {
    const changes = turnChanges(startJson, def);
    if (changes.added.length || changes.changed.length || changes.menu || changes.areas?.length) return changes;
}

/** An assistant line of the saved conversation: its text, the step rows and what the turn changed. */
export type AssistantEntry = TurnMeasurements & { canCorrect?: true; role: string; content: string; toolCalls?: unknown[]; changes?: ReturnType<typeof turnChanges>; receipt?: TurnReceipt; testOutcome?: Obj };

/**
 * The assistant line of the snapshot, or null when the turn wrote no text and ran no step. A turn
 * with steps and no text keeps its line with empty content, so a reload still shows its steps; the
 * model reads it back as one line naming those steps (./turnLoop.js sanitizeHistory), since an
 * empty reply is not one a provider takes.
 */
export function assistantEntry(parts: readonly string[], turn: StepTurn, start: { startJson: string } | null | undefined, def: unknown): AssistantEntry | null {
    const content = joinReply(parts);
    const steps = turn.steps ?? [];
    const entry: AssistantEntry = { role: 'assistant', content };
    if (turn.contextWindow) entry.contextWindow = turn.contextWindow;
    if (turn.modelUsage) entry.modelUsage = turn.modelUsage;
    if (steps.length) entry.toolCalls = withinBytes(steps);
    if (turn.canCorrect) entry.canCorrect = true;
    const changes = start && visibleChanges(start.startJson, def);
    if (changes) entry.changes = changes;
    const receipt = cleanReceipt(turn.receipt);
    if (receipt) entry.receipt = receipt;
    if (turn.testRun) entry.testOutcome = testOutcome(turn.testRun, turn.mutatingToolCalls ?? 0);
    return content || entry.toolCalls || entry.changes ? entry : null;
}
