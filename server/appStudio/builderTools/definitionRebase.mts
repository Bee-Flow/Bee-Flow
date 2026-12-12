/**
 * The AI builder's rebase of the app DEFINITION: what a save that lost the race does.
 *
 * Every builder tool changes the draft through named operations: a tool call, `{ name, args }`.
 * The dispatcher (builderTools.js applyToolCall) logs each successful call that changed the
 * definition on the draft wrapper (`_unsavedOps`), with the ids the call made, until the next
 * save lands. When that save finds a newer version (a person, another tab, an MCP client or a
 * data model save that rewrote the definition saved in between), persistence.js persistDraft
 * calls `replayUnsavedOps`: the logged calls run again, in order, on the newer definition. The
 * result is saved against the newer version, so the other side's work and the turn's own both
 * stay. A call that does not fit any more (its screen is gone, its form name is taken) stops the
 * replay; the save then keeps the newer version and says so. This is the rule the data model
 * already follows (dataToolsShared.persistDataModel's `rebase`).
 *
 * A replayed call makes its ids again (ops.uniqueId is random). The model already read the
 * first ones, so the new ids are renamed to them when the call made the same number of each
 * kind; otherwise the save reports `idsChanged` and the model is told to read the draft again.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const ops = nodeRequire('../definitionOps') as { collectIds: (def: unknown) => Set<string> };

type Obj = Record<string, unknown>;

/**
 * The draft state besides the definition that a call reads, as it was just before the call ran.
 * app_add_components reads the batches this turn already added (a corrected resend of a batch
 * that landed in part builds only what did not land) and the screens added or built last (where a
 * batch without a parent goes). Replayed with the state as it is after the turn's calls, the
 * resend would build again what already landed, and a batch without a parent could go to a screen
 * added later.
 */
export const REPLAY_STATE_KEYS = ['_addedBatches', '_lastAddedScreenId', '_lastTouchedScreenId'] as const;
export type ReplayState = Partial<Record<typeof REPLAY_STATE_KEYS[number], unknown>>;

/** One logged call: what ran, with which arguments, the ids it made (in document order) and the state it read. */
export interface UnsavedOp { name: string; args: Obj; minted: string[]; state?: ReplayState }

/** What a rebase answers: the definition to save, or why it stopped. */
export type RebaseOutcome =
    | { def: Obj; unchanged?: true; idsChanged?: true }
    | { error: string };

/** Runs one builder tool call on a draft wrapper (the dispatcher's own switch). */
export type ApplyCall = (name: string, args: Obj, draftWrap: Obj) => unknown;

/** The data side a replayed call may save again (app_set_roles mirrors roles into both documents). */
const DATA_SIDE_KEYS = ['dataModel', 'dataModelVersion', 'rowCounts', 'datasetIds', 'linkedTables'] as const;

const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The definition as text: what "the call changed the definition" is compared on. */
export function definitionKey(def: unknown): string {
    return JSON.stringify(def ?? null);
}

/** The ids of screens, sections, components and actions, in document order. */
function idList(def: unknown): string[] {
    return [...ops.collectIds(def)];
}

/** The ids `after` has that `before` did not, in the order `after` holds them. */
export function mintedIds(before: unknown, after: unknown): string[] {
    const had = new Set(idList(before));
    return idList(after).filter((id) => !had.has(id));
}

/** The calls that changed the definition since the last save landed. */
export function unsavedOps(draftWrap: unknown): UnsavedOp[] {
    const log = isObject(draftWrap) ? draftWrap._unsavedOps : null;
    return Array.isArray(log) ? log as UnsavedOp[] : [];
}

/** A copy of the state a call reads besides the definition (the dispatcher, before the call). */
export function replayState(draftWrap: unknown): ReplayState {
    const state: ReplayState = {};
    if (!isObject(draftWrap)) return state;
    for (const key of REPLAY_STATE_KEYS) if (draftWrap[key] !== undefined) state[key] = structuredClone(draftWrap[key]);
    return state;
}

/** Log a call that changed the definition (the dispatcher, after a successful call), with the state it read. */
export function noteUnsavedOp(draftWrap: Obj, name: string, args: unknown, before: unknown, state: ReplayState = {}): void {
    const entry: UnsavedOp = { name, args: isObject(args) ? structuredClone(args) : {}, minted: mintedIds(before, draftWrap.def), state };
    draftWrap._unsavedOps = [...unsavedOps(draftWrap), entry];
}

/** What the definition was before a call that may change it: the definition, its key and the state the call reads. */
export type DefinitionBefore = { def: unknown; key: string; state: ReplayState };

/**
 * The dispatcher, before a mutating call: what the definition is now, or null when the draft
 * carries none (nothing to log then).
 */
export function definitionBefore(draftWrap: unknown): DefinitionBefore | null {
    if (!isObject(draftWrap) || draftWrap.def === undefined) return null;
    return { def: draftWrap.def, key: definitionKey(draftWrap.def), state: replayState(draftWrap) };
}

/** The dispatcher, after the call: log it when it went through and changed the definition. */
export function noteIfChanged(before: DefinitionBefore, draftWrap: Obj, name: string, args: unknown, result: unknown): void {
    if (isObject(result) && result.error) return;
    if (definitionKey(draftWrap.def) === before.key) return;
    noteUnsavedOp(draftWrap, name, args, before.def, before.state);
}

/** Every save that landed, and every adopted newer version, starts a new log. */
export function clearUnsavedOps(draftWrap: Obj): void {
    draftWrap._unsavedOps = [];
}

/** The prefix of an id (scr, sec, cmp, act). */
const kindOf = (id: string): string => id.slice(0, id.indexOf('_'));

/** Whether `c` can be part of an id (so an id next to it is part of a longer word). */
const isWordChar = (c: string): boolean => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c === '_';

/** `text` with each whole occurrence of `from` replaced by `to` (an id inside an expression too). */
function replaceToken(text: string, from: string, to: string): string {
    let out = '';
    let at = 0;
    for (let hit = text.indexOf(from); hit !== -1; hit = text.indexOf(from, hit + from.length)) {
        const before = hit > 0 ? text[hit - 1] : '';
        const after = text[hit + from.length] ?? '';
        if (isWordChar(before) || isWordChar(after)) continue;
        out += text.slice(at, hit) + to;
        at = hit + from.length;
    }
    return at === 0 ? text : out + text.slice(at);
}

/** A copy of `value` with every id in `map` renamed, in keys and in text. */
export function renameIds(value: unknown, map: ReadonlyMap<string, string>): unknown {
    const rename = (text: string): string => {
        let out = text;
        for (const [from, to] of map) if (out.includes(from)) out = replaceToken(out, from, to);
        return out;
    };
    if (typeof value === 'string') return rename(value);
    if (Array.isArray(value)) return value.map((v) => renameIds(v, map));
    if (!isObject(value)) return value;
    const out: Obj = {};
    for (const [key, v] of Object.entries(value)) out[rename(key)] = renameIds(v, map);
    return out;
}

/**
 * `def` with the ids a replayed call made (`made`) renamed to the ones the first run made
 * (`wanted`), pair by pair. Null when they cannot be paired: another count, another kind, or a
 * wanted id the newer definition already uses.
 */
export function alignIds(def: Obj, made: string[], wanted: string[]): Obj | null {
    if (made.length !== wanted.length) return null;
    const present = new Set(idList(def));
    const map = new Map<string, string>();
    for (let i = 0; i < made.length; i += 1) {
        const from = made[i];
        const to = wanted[i];
        if (from === to) continue;
        if (kindOf(from) !== kindOf(to) || present.has(to)) return null;
        map.set(from, to);
    }
    return map.size ? renameIds(def, map) as Obj : def;
}

/**
 * Run the logged calls again on `serverDef` (the newer definition the save found). The calls run
 * on a copy of the draft wrapper, so a replay that stops leaves the draft as it was; a replay
 * that runs through hands back the data side a call saved again. Each call runs with the state it
 * read the first time (REPLAY_STATE_KEYS); its ids are those of the first run, and the replayed
 * definition is renamed back to them. `apply` is the dispatcher's switch (no repeat ladder, no
 * logging: these calls already passed them once).
 */
export async function replayUnsavedOps(serverDef: Obj, draftWrap: Obj, apply: ApplyCall): Promise<RebaseOutcome> {
    const log = unsavedOps(draftWrap);
    if (!log.length) return { def: serverDef, unchanged: true };
    const scratch: Obj = { ...draftWrap, def: serverDef, _lastRejected: null, _unsavedOps: [] };
    let idsChanged = false;
    for (const op of log) {
        for (const key of REPLAY_STATE_KEYS) scratch[key] = op.state && op.state[key] !== undefined ? structuredClone(op.state[key]) : undefined;
        const before = scratch.def;
        let result: unknown;
        try {
            result = await apply(op.name, structuredClone(op.args), scratch);
        } catch (e) {
            result = { error: (e as Error).message };
        }
        if (isObject(result) && typeof result.error === 'string') return { error: `${op.name} could not be applied again: ${result.error}` };
        const made = mintedIds(before, scratch.def);
        const aligned = alignIds(scratch.def as Obj, made, op.minted);
        if (aligned) scratch.def = aligned;
        else idsChanged = true;
    }
    for (const key of DATA_SIDE_KEYS) if (scratch[key] !== draftWrap[key]) draftWrap[key] = scratch[key];
    return { def: scratch.def as Obj, ...(idsChanged ? { idsChanged: true as const } : {}) };
}

/** What a save that rebased tells the model on the tool result (empty when it did not rebase). */
export function rebaseHints(persisted: unknown): string[] {
    if (!isObject(persisted)) return [];
    if (persisted.adopted) return ['The app was saved somewhere else in the meantime: the draft now holds that newer version. Read it again (app_get_draft) before you change what someone else may have changed.'];
    if (!persisted.rebased) return [];
    return [persisted.idsChanged
        ? 'The app was saved somewhere else in the meantime: your change was applied again on that newer version, and its new ids differ from the ones above. Read them with app_get_draft before you refer to them.'
        : 'The app was saved somewhere else in the meantime: your change was applied again on that newer version, so both are kept.'];
}
