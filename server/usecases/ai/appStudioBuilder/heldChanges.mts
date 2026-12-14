/**
 * App Studio Builder — changes that wait for the user's confirmation.
 *
 * A few builder calls take effect on live data at once (the data model is not
 * held back by publishing): writing to existing rows, arming a mailbox hook
 * that then runs on every incoming mail, and changes that give more people
 * access to data (column rights, table access rules, roles and the role
 * mapping). The in-product builder does not run those on the model's word.
 * It holds the call, shows the user a confirmation card (the same
 * `review_questions` card as app_ask_questions, one question with two
 * answers), and ends the turn. The held call is kept in the session snapshot;
 * when the user's next message is the card's answer "Apply this change", the
 * route runs exactly that call before the model's first round and tells the
 * model the outcome in a machine note. Any other message leaves it unapplied.
 *
 * What counts as giving more access, per call:
 *   app_upsert_table  on an existing table: a change of its access rules, or a
 *                     field whose column rights get wider (rights removed, a
 *                     role added to read or write); on a new table: a right
 *                     for the public role. A dry run never waits.
 *   app_set_roles     a new role key, a changed role mapping (default or
 *                     groups), or the organisation member list switched on.
 * Both only while the app holds rows: on an app with no stored data a change
 * of rights exposes nothing, and building a new app's roles stays one step.
 *   app_update_records  every write (the `updates` form, or a filter with
 *                     dry_run:false); a dry run never waits.
 *   app_set_mailbox_hook  arming or changing a hook (switching it off never waits).
 *   app_run_derive    the real run over the stored rows (dryRun: false); a dry
 *                     run, a try-out of unsaved rules and a status read never wait.
 *   app_upsert_source, app_remove_source, app_run_data_job (mode "run")  a source's
 *                     mapping, its removal and a real load (appStudio/warehouse/heldSources.mts).
 *   app_propose_field_change  the start of a field's change route (start: true);
 *                     the proposal itself writes nothing and never waits.
 *   app_propose_expectation  always: what saved tests expect changes only when a
 *                     person confirms it. The tool checks the proposal first and
 *                     the loop holds it after the call (holdProposal): ONE card
 *                     per cause, every change in it with before and after.
 *   app_propose_baseline  always: a baseline is approved by a person. The tool runs the screen test once
 *                     and its drawing waits as a proposal; the card's "apply" approves it.
 *   any call after which app code reaches more (heldCode.mts): undone and held.
 *   any data model save of a published app that the check of the live app
 *                     refuses for acknowledgements (holdGoLiveSave, after the
 *                     call): the card lists each line, and "apply" runs the call
 *                     again with those lines acknowledged by the user.
 */

import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { saveAfterCall } from './saveAfterCall.mts';
import type { PersistResult } from './saveAfterCall.mts';
import { asConfirmed, inBuilderCall } from '../../../appStudio/goLive/saveScope.mts';
import type { HeldRefusal } from '../../../appStudio/goLive/saveScope.mts';
import { APPLY, MAX_HELD_ARGS_CHARS, SKIP, WAITS_MSG, appliedAs, isObj, localCard, oneLine } from './heldCard.mts';
import type { ConfirmCard, HeldChange, Send, TurnLike } from './heldCard.mts';
import { mayTouchCode, codeWidening } from '../../../appStudio/codeReachPolicy.mts';
import { isBuilderTurn } from '../../../appStudio/builderTools/builderTurnRights.mts';
import { REMOVE_IN_SOURCES, runAsBuilder, sourceTableRefusal } from './heldElsewhere.mts';
import { holdCodeWidening } from './heldCode.mts';
import { recordStep } from './turnRecord.mts';

const nodeRequire = createRequire(import.meta.url);
const { parseAnswersText } = nodeRequire('../../../automation/builderTools/questionAnswers.js') as {
    parseAnswersText: (content: unknown) => { prompt: string; answer: string }[] | null;
};

type Obj = Record<string, unknown>;
type Field = { id?: string; key?: string; access?: unknown };
type Table = { id?: string; key?: string; name?: string; fields?: Field[]; access?: unknown };
type Model = { tables?: Table[]; roles?: Array<{ key?: string }>; roleMapping?: unknown; directory?: { orgMembers?: boolean }; connectors?: Array<{ id?: string; kind?: string }> };
type Draft = { dataModel?: unknown; rowCounts?: Record<string, unknown> | null; def?: { actions?: unknown } | null };

export type { CardChange, ConfirmCard, HeldChange } from './heldCard.mts';
export { APPLY, SKIP } from './heldCard.mts';
const { PUBLIC_ROLE_KEY: PUBLIC_ROLE } = nodeRequire('../../../core/dataEngine/dataModel/vocabulary.js') as { PUBLIC_ROLE_KEY: string };

import { PROPOSE_BASELINE, PROPOSE_EXPECTATION, isTestProposal } from './heldProposal.mts';
export { PROPOSE_BASELINE, PROPOSE_EXPECTATION, holdProposal } from './heldProposal.mts';
export const PROPOSE_FIELD_CHANGE = 'app_propose_field_change';
const { WAREHOUSE_CONFIRMABLE, warehouseConfirmPrompt, recipeNeedsConfirm } = nodeRequire('../../../appStudio/warehouse/heldSources.mts') as typeof import('../../../appStudio/warehouse/heldSources.mts');
export const CONFIRMABLE_TOOLS: ReadonlySet<string> = new Set(['app_update_records', 'app_seed_records', 'app_set_mailbox_hook', 'app_upsert_table', 'app_set_roles', 'app_run_derive', PROPOSE_EXPECTATION, PROPOSE_BASELINE, PROPOSE_FIELD_CHANGE, ...WAREHOUSE_CONFIRMABLE]);

const quoted = (t: unknown): string => `"${oneLine(t).slice(0, 80)}"`;
const modelOf = (draft: Draft): Model => (isObj(draft.dataModel) ? draft.dataModel as Model : {});
const tablesOf = (m: Model): Table[] => (Array.isArray(m.tables) ? m.tables : []);
const hasRows = (draft: Draft): boolean => Object.values(isObj(draft.rowCounts) ? draft.rowCounts : {}).some((n) => Number(n) > 0);
const stable = (v: unknown): string => JSON.stringify(v ?? null, (_k, x) => (isObj(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));

function tableName(m: Model, tableId: unknown): string {
    const t = tablesOf(m).find((x) => x.id === tableId);
    return quoted(t?.name || t?.key || tableId);
}

function list(v: unknown): string[] | null {
    return Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : null;
}

/** True when `after` reaches a role `before` did not (null = every role). */
function gains(before: string[] | null, after: string[] | null): boolean {
    if (before === null) return false;
    if (after === null) return true;
    return after.some((r) => !before.includes(r));
}

/** Column rights (core/dataEngine/columnRights.mts): read left out = every role; write left out follows read. */
function fieldWidens(before: unknown, after: unknown): boolean {
    const b = isObj(before) ? before : {};
    const a = isObj(after) ? after : {};
    const bRead = list(b.read);
    const aRead = list(a.read);
    return gains(bRead, aRead) || gains(list(b.write) ?? bRead, list(a.write) ?? aRead);
}

function namesPublic(table: Table): boolean {
    const access = isObj(table.access) ? table.access : {};
    if (isObj(access.roles) && Object.hasOwn(access.roles, PUBLIC_ROLE)) return true;
    return (table.fields || []).some((f) => isObj(f?.access) && ['read', 'write'].some((k) => (list((f.access as Obj)[k]) || []).includes(PUBLIC_ROLE)));
}

function upsertTablePrompt(args: Obj, draft: Draft): string | null {
    if (args.dryRun === true) return null;
    const m = modelOf(draft);
    const { mergeTableOp } = nodeRequire('../../../appStudio/builderTools/dataToolsTables.js') as {
        mergeTableOp: (model: unknown, a: unknown, rc: unknown) => { error?: string; table?: Table };
    };
    let merged: { error?: string; table?: Table };
    try { merged = mergeTableOp(structuredClone(m), args, draft.rowCounts || {}); } catch { return null; }
    if (merged.error || !merged.table) return null; // the tool refuses it itself
    const after = merged.table;
    const before = tablesOf(m).find((t) => t.id === after.id) || null;
    const name = quoted(after.name || after.key);
    if (!before) return namesPublic(after) ? `Create table ${name} with rights for public visitors?` : null;
    if (!hasRows(draft)) return null;
    const what: string[] = [];
    if (args.access !== undefined && stable(before.access) !== stable(after.access)) what.push('its access rules');
    const wider = (after.fields || []).filter((f) => {
        const old = (before.fields || []).find((o) => (o.id && o.id === f.id) || o.key === f.key);
        return old && fieldWidens(old.access, f.access);
    }).map((f) => oneLine(f.key));
    if (wider.length) what.push(`wider column rights on ${wider.slice(0, 6).join(', ')}${wider.length > 6 ? ', …' : ''}`);
    return what.length ? `Change who may see or edit data in table ${name}: ${what.join('; ')}?` : null;
}

function setRolesPrompt(args: Obj, draft: Draft): string | null {
    if (!hasRows(draft)) return null;
    const m = modelOf(draft);
    const known = new Set((Array.isArray(m.roles) ? m.roles : []).map((r) => r?.key));
    const added = (Array.isArray(args.roles) ? args.roles : []).map((r) => (isObj(r) ? r.key : null))
        .filter((k): k is string => typeof k === 'string' && !known.has(k));
    const what: string[] = [];
    if (added.length) what.push(`new roles ${added.slice(0, 6).join(', ')}`);
    if (isObj(args.roleMapping)) {
        const before = isObj(m.roleMapping) ? m.roleMapping : { default: 'app', byGroup: {} };
        const rm = args.roleMapping;
        if (rm.default !== undefined && rm.default !== before.default) what.push(`everyone without a group mapping gets ${quoted(rm.default)}`);
        if (rm.byGroup !== undefined && stable(rm.byGroup) !== stable(before.byGroup ?? {})) what.push('a new group-to-role mapping');
    }
    if (args.orgDirectory === true && m.directory?.orgMembers !== true) what.push('the app may read the organisation\'s member list');
    return what.length ? `Change the app's roles: ${what.join('; ')}?` : null;
}

function updateRecordsPrompt(args: Obj, draft: Draft): string | null {
    const m = modelOf(draft);
    const table = tableName(m, args.tableId);
    if (Array.isArray(args.updates)) {
        const keys = new Set<string>();
        for (const u of args.updates) if (isObj(u) && isObj(u.values)) for (const k of Object.keys(u.values)) keys.add(k);
        return `Write new values to ${args.updates.length} existing row(s) of table ${table}${keys.size ? ` (${[...keys].slice(0, 6).join(', ')})` : ''}?`;
    }
    if (args.dry_run !== false) return null;
    const keys = isObj(args.values) ? Object.keys(args.values) : [];
    const max = Number.isInteger(args.max) ? args.max : null;
    return `Write new values${keys.length ? ` (${keys.slice(0, 6).join(', ')})` : ''} to ${max ? `up to ${max}` : 'the'} existing rows of table ${table} that match a filter?`;
}

function mailboxHookPrompt(args: Obj, draft: Draft): string | null {
    if (args.actionId === null || typeof args.actionId !== 'string') return null;
    const actions = isObj(draft.def?.actions) ? draft.def.actions : {};
    const action = Object.hasOwn(actions, args.actionId) && isObj(actions[args.actionId]) ? actions[args.actionId] as Obj : null;
    const label = quoted(action && typeof action.name === 'string' && action.name ? action.name : args.actionId);
    const what = args.target === 'thread' ? 'new conversation' : 'new incoming message';
    return `Run the action ${label} automatically for every ${what} in mailbox ${quoted(args.connectorId)}, once the app is published?`;
}

function runDerivePrompt(args: Obj, draft: Draft): string | null {
    if (args.dryRun !== false || args.status === true) return null;
    const rows = Number((isObj(draft.rowCounts) ? draft.rowCounts : {})[String(args.tableId)]) || 0;
    return `Run the derive rules over the ${rows > 0 ? `${rows} existing row(s)` : 'existing rows'} of table ${tableName(modelOf(draft), args.tableId)}? They overwrite the fields the rules fill.`;
}

/** The one-line question for a call that waits for the user's confirmation, or null when it may run. */
export function confirmationPrompt(name: string, args: unknown, draft: Draft): string | null {
    if (!CONFIRMABLE_TOOLS.has(name)) return null;
    const a = isObj(args) ? args : {};
    switch (name) {
        case 'app_update_records': return updateRecordsPrompt(a, draft);
        // Seeding by key can overwrite real rows, just like a record update.
        case 'app_seed_records': return Array.isArray(a.matchOn) && a.matchOn.length
            ? `Add rows to ${tableName(modelOf(draft), a.tableId)} and update existing rows that match ${quoted(a.matchOn.join(', '))}?` : null;
        case 'app_set_mailbox_hook': return mailboxHookPrompt(a, draft);
        case 'app_upsert_table': return upsertTablePrompt(a, draft);
        case 'app_set_roles': return setRolesPrompt(a, draft);
        case 'app_run_derive': return runDerivePrompt(a, draft);
        case PROPOSE_FIELD_CHANGE: return (nodeRequire('../../../appStudio/builderTools/fieldChangeTool.mts') as typeof import('../../../appStudio/builderTools/fieldChangeTool.mts'))
            .fieldChangePrompt(a, tableName(modelOf(draft), a.tableId));
        // The warehouse's sources: their mapping, removal and a real load (appStudio/warehouse/heldSources.mts).
        default: return warehouseConfirmPrompt(name, a, draft);
    }
}

export type HoldOutcome = { held: HeldChange; card: ConfirmCard; result: Obj } | { result: Obj } | null;

/**
 * What the gate does with a call: null to let it run, or the tool result the
 * model reads instead, with the change to hold and its card when it is held.
 */
export function holdCall(name: string, args: unknown, draft: Draft): HoldOutcome {
    const prompt = confirmationPrompt(name, args, draft);
    if (!prompt) return null;
    const a = isObj(args) ? args : {};
    if (JSON.stringify(a).length > MAX_HELD_ARGS_CHARS) {
        return { result: { error: `${name} changes live data and needs the user's confirmation, but this call is too large to hold for it. Split it into smaller calls.` } };
    }
    const card: ConfirmCard = { id: `confirm_${randomUUID()}`, header: 'Confirm change', prompt: prompt.slice(0, 1000), options: [APPLY, SKIP] };
    return {
        // The card names what the steps break; the person's "apply" is the confirmation the save asks for. The model cannot give it.
        held: { name, args: name === 'app_set_recipe' && recipeNeedsConfirm(a, draft) ? { ...a, confirm: true } : a, prompt: card.prompt },
        card,
        result: {
            error: `Not applied yet: ${name} changes live data, so it waits for the user's confirmation (the chat shows them a card). End your turn now with one short sentence that says what waits for their confirmation. Do not call it again: when they confirm, it is applied for you.`,
            msg: WAITS_MSG,
        },
    };
}

const strings = (v: unknown): string[] | null => (Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string') : null);

/** The held change of the last turn, and whether this message is the card's answer "apply". */
export function readConfirmation(prior: unknown, message: unknown): { held: HeldChange; confirmed: boolean } | null {
    if (!isObj(prior) || typeof prior.name !== 'string' || !isObj(prior.args) || typeof prior.prompt !== 'string') return null;
    const acks = strings(prior.acks);
    const widens = strings(prior.widens);
    if (!CONFIRMABLE_TOOLS.has(prior.name) && !acks && !widens) return null;
    const apply = typeof prior.apply === 'string' ? prior.apply : null;
    const held: HeldChange = { name: prior.name, args: prior.args, prompt: prior.prompt, ...(acks ? { acks } : {}), ...(widens ? { widens } : {}), ...(apply ? { apply } : {}) };
    const answer = (parseAnswersText(message) || []).find((p) => oneLine(p.prompt) === oneLine(held.prompt));
    // "Apply" as the card showed it, in the person's language, or the English one.
    return { held, confirmed: !!answer && [APPLY, apply].includes(oneLine(answer.answer)) };
}

/** What the model is told about the held change at the start of the next turn. */
export function confirmationNoteBody(held: HeldChange, outcome: { applied: boolean; result?: unknown; reason?: string }): string {
    if (!outcome.applied) {
        return `The change you held last turn was NOT applied (${outcome.reason || 'the user did not confirm it'}): ${held.prompt} Do not make it unless the user asks for it again.`;
    }
    const text = JSON.stringify(outcome.result ?? null);
    return `The user confirmed the change you held last turn, and it was run for you now: ${held.name} → ${text.length > 4000 ? `${text.slice(0, 4000)}…` : text} Do not call it again.`;
}

// ── The route's side ─────────────────────────────────────────────────

type SendError = (code: string, message: string) => void;
type DraftWrap = Draft & { appId?: string | null; version?: number; [k: string]: unknown };

/** The refusal of every call after a change was held this turn: the turn ends at the card. */
export function heldWait(turn: { heldChange: HeldChange | null }): Obj | null {
    return turn.heldChange ? { error: 'A change waits for the user\'s confirmation: end your turn now.' } : null;
}

/**
 * The gate of the build loop: null to run the call, or the result the model reads (the card is sent here).
 * A builder's turn (not the owner's) puts up no card: the person cannot confirm for the owner, and
 * the save itself holds for the owner what the owner must confirm (./builderSaves.mts).
 * The raw table of a source is never removed on its own (./heldElsewhere.mts).
 */
export function gateConfirmable(name: string, args: unknown, turn: TurnLike, ctx: { draftWrap: Draft; send: Send }): Obj | null {
    const sourced = sourceTableRefusal(name, args, ctx.draftWrap);
    if (sourced) return sourced;
    if (isBuilderTurn(ctx.draftWrap)) return null;
    const hold = holdCall(name, args, ctx.draftWrap);
    if (!hold) return null;
    if ('held' in hold) {
        turn.heldChange = { ...hold.held, ...appliedAs(ctx.draftWrap) };
        ctx.send('review_questions', { questions: [localCard(hold.card, ctx.draftWrap)] });
    }
    return hold.result;
}

/**
 * A builder call whose data model save the check of the live app refused (appStudio/goLive/
 * modelGate.mts, kept in the save scope). Under `warn` the user acknowledges it on a card: the
 * call is held with the keys the card lists, and runs again on their "apply" with those keys as
 * their acknowledgements. A refusal no card can answer (a reason, a second person, a field the
 * live version reads under `block`) goes back to the model, saying where the user decides it.
 * Null when the call was not refused by that check.
 */
export function holdGoLiveSave({ name, args, result }: { name: string; args: unknown; result: unknown }, refusal: HeldRefusal | null, turn: TurnLike, ctx: { send: Send; draftWrap?: unknown }): Obj | null {
    if (!refusal || !isObj(result) || !result.error) return null;
    if (refusal.outcome !== 'needs_ack' || !refusal.missingAcks.length) {
        const where = name === 'app_remove_source' ? REMOVE_IN_SOURCES : 'The user decides this in the app editor: they open the data model there and save the change, answering the check.';
        return { error: `${oneLine(result.error)} ${where} Tell them, and do not retry this call.` };
    }
    const a = isObj(args) ? args : {};
    if (JSON.stringify(a).length > MAX_HELD_ARGS_CHARS) return { error: `${oneLine(result.error)} This call is too large to hold for the user's acknowledgement. Split it into smaller calls.` };
    const wanted = new Set(refusal.missingAcks);
    // One line, as the card's answer text needs.
    const shown = refusal.lines.filter((l) => wanted.has(l.key)).map((l) => oneLine(l.text));
    const n = refusal.missingAcks.length;
    const prompt = `This change affects the published app and needs your acknowledgement (${n} ${n === 1 ? 'change' : 'changes'}): ${shown.slice(0, 8).join(' ')}${shown.length > 8 ? ' …' : ''} Apply it anyway?`;
    const card: ConfirmCard = { id: `confirm_${randomUUID()}`, header: 'Confirm change to the live app', prompt: prompt.slice(0, 1000), options: [APPLY, SKIP] };
    turn.heldChange = { name, args: a, prompt: card.prompt, acks: [...refusal.missingAcks], ...appliedAs(ctx.draftWrap) };
    ctx.send('review_questions', { questions: [localCard(card, ctx.draftWrap)] });
    return {
        error: `Not applied yet: ${name} changes the data model of the published app, so it waits for the user's acknowledgement (the chat shows them a card with each change). End your turn now with one short sentence on what waits. Do not call it again: when they confirm, it is applied for you.`,
        msg: WAITS_MSG,
    };
}

/** One builder call through the check of the live app: a refusal it can hold becomes a card, and so does a call that widens what code reaches. */
export async function runBuilderCall<R>(name: string, args: unknown, turn: TurnLike, ctx: { draftWrap: unknown; send: Send }, apply: (n: string, a: unknown, d: unknown) => Promise<R>): Promise<R | Obj> {
    const def = isObj(ctx.draftWrap) ? ctx.draftWrap.def : undefined;
    const before = mayTouchCode(name, args, def) ? structuredClone(def) : undefined;
    if (isBuilderTurn(ctx.draftWrap)) return runAsBuilder(name, args, ctx.draftWrap as Obj, before, apply);
    const { value, refusal } = await inBuilderCall(() => apply(name, args, ctx.draftWrap));
    const held = holdGoLiveSave({ name, args, result: value }, refusal, turn, ctx);
    if (held) return held;
    return (before !== undefined ? holdCodeWidening({ name, args, before, result: value }, turn, ctx) : null) ?? value;
}

type ApplyProposal = (draftWrap: unknown, held: unknown) => Promise<Obj>;

/**
 * The held call run on the user's "apply": a proposal goes to the tests, any other call to the
 * builder; a save the check of the live app held counts the keys its card listed as theirs.
 */
async function applyHeld(held: HeldChange, draftWrap: DraftWrap, apply: (n: string, a: unknown, d: unknown) => Promise<unknown>, applyProposal?: ApplyProposal): Promise<unknown> {
    if (held.acks) return asConfirmed(String(draftWrap.userId ?? ''), held.acks, () => Promise.resolve(apply(held.name, held.args, draftWrap)));
    if (held.widens) {
        if (isBuilderTurn(draftWrap)) return { error: 'Only the owner can approve access for app code.' };
        const before = structuredClone(draftWrap.def);
        const result = await apply(held.name, held.args, draftWrap);
        // The draft can change while a card is open. An approval covers only the access it described.
        if (codeWidening(before, draftWrap.def).some(reason => !held.widens?.includes(reason))) {
            draftWrap.def = before;
            return { error: 'The access requested by this event changed. Ask the owner to review it again.' };
        }
        return result;
    }
    if (!isTestProposal(held.name)) return apply(held.name, held.args, draftWrap);
    const tools = nodeRequire('../../../appStudio/builderTools/runTools.mts') as { applyHeldProposal: ApplyProposal; applyHeldBaseline: ApplyProposal };
    const run = applyProposal ?? (held.name === PROPOSE_BASELINE ? tools.applyHeldBaseline : tools.applyHeldProposal);
    const out = await run(draftWrap, held.args);
    return out.ok ? out : { error: Array.isArray(out.skipped) ? `nothing applied: ${out.skipped.join(', ')}` : out.error };
}

/**
 * Start of a turn: the change held last turn runs when this message is the
 * card's "apply" answer, and is dropped otherwise. Returns the note body for
 * the model, or null when nothing was held. Its save is the build loop's
 * (./saveAfterCall.mts): one that stopped sends the conflict and the newer
 * version, ends the turn after the model's answer, and the change is reported
 * as not applied.
 */
export async function settleHeldChange({ prior, message, workMode, draftWrap, send, sendError, turn, applyProposal }: {
    prior: unknown; message: unknown; workMode: unknown; draftWrap: DraftWrap; send: Send; sendError: SendError; turn: TurnLike;
    /** How a confirmed test-change proposal is applied (appStudio/builderTools/runTools.mts by default). */
    applyProposal?: ApplyProposal;
}): Promise<string | null> {
    const read = readConfirmation(prior, message);
    if (!read) return null;
    const { held, confirmed } = read;
    if (!confirmed) return confirmationNoteBody(held, { applied: false });
    if (workMode === 'discuss') return confirmationNoteBody(held, { applied: false, reason: 'the chat is in Just advise mode, which changes nothing' });
    const tools = nodeRequire('../../../appStudio/builderTools') as {
        applyToolCall: (n: string, a: unknown, d: unknown) => Promise<unknown>;
        persistDraft: (d: DraftWrap) => Promise<PersistResult>;
        MUTATING_TOOLS: Set<string>; DATA_MODEL_TOOLS: Set<string>;
        savesDraftAfter: (name: string) => boolean;
    };
    const { toolCallEvent } = nodeRequire('./toolCallEvents') as { toolCallEvent: (n: string, a: unknown, r: unknown, ok: boolean, d: unknown) => Obj };
    const { dataModelEvent } = nodeRequire('./dataModelEvent') as { dataModelEvent: (d: unknown) => unknown };
    const result = await applyHeld(held, draftWrap, tools.applyToolCall, applyProposal);
    const ok = !(isObj(result) && result.error);
    turn.toolCallCount += 1;
    const event = toolCallEvent(held.name, held.args, result, ok, draftWrap);
    send('tool_call', event);
    recordStep(turn, event); // its step row survives a reload, like any call of the turn (./turnRecord.mts)
    if (!ok) {
        const where = held.name === 'app_remove_source' ? ` ${REMOVE_IN_SOURCES}` : '';
        return confirmationNoteBody(held, { applied: false, reason: `the builder refused it: ${oneLine((result as Obj).error).slice(0, 300)}${where}` });
    }
    // A confirmed test change is no build: it leaves the draft as it is.
    if (isTestProposal(held.name)) return confirmationNoteBody(held, { applied: true, result });
    turn.mutatingToolCalls += 1;
    turn.builtThisTurn = true;
    const saved = tools.savesDraftAfter(held.name) ? await saveAfterCall(turn, result, { send, sendError, draftWrap }, tools.persistDraft) : null;
    // The data side the call wrote is stored either way: the editor reloads it.
    if (tools.DATA_MODEL_TOOLS.has(held.name)) send('data_model', dataModelEvent(draftWrap));
    if (saved && !saved.saved) return confirmationNoteBody(held, { applied: false, reason: `it could not be saved: ${oneLine(saved.error).slice(0, 400)}` });
    return confirmationNoteBody(held, { applied: true, result });
}
