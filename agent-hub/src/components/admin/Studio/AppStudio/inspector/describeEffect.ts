import { childStepLists } from '@shared/appDefinition/stepFlow.mjs';
import type { TranslateFn } from '@/hooks/useTranslation';
import { eventText } from '../editor/nodeLogicSummary';
import type { ActionStep } from '../flow/stepCatalog';
import { stepPhrase } from '../flow/stepPhrases';
import type { PhraseContext } from '../flow/phraseArgs';
import type { AppAction, AppDefinition } from './appDefinition';
import { pickClauses } from './effectClauses';
import type { Item } from './effectClauses';
import { slotIds } from './eventSlots';

/**
 * What an action does, in ONE plain sentence: "Adds a row to Requests, emails the manager and
 * opens the Thanks screen." The author of an app never has to read the step list; the agent builds
 * it and this sentence says what it ended up as.
 *
 * Every word comes from the `studio_apps_effects` dictionary (the verb phrases of the step kinds,
 * the joiners, the plural forms), so Dutch is a catalogue, not a branch in this file.
 */

const NS = 'studio_apps_effects';

export type EffectState = 'empty' | 'single' | 'flow' | 'missing';

export interface EffectDescription {
    text: string;
    state: EffectState;
}

export interface EffectOptions {
    t: TranslateFn;
    titleFor?: PhraseContext['titleFor'];
    tableName?: PhraseContext['tableName'];
}

/**
 * What a bare action does after it succeeded: the message and the screen of its `onSuccess`. They
 * are part of what the author sees happen, so they read as steps of their own.
 */
function successSteps(action: AppAction): ActionStep[] {
    const effect = action.onSuccess;
    if (!effect || typeof effect !== 'object') return [];
    const steps: ActionStep[] = [];
    if (effect.toast && typeof effect.toast === 'object') steps.push({ kind: 'toast', message: effect.toast.message });
    if (typeof effect.navigateTo === 'string' && effect.navigateTo) steps.push({ kind: 'navigate', screenId: effect.navigateTo });
    return steps;
}

/** The steps of one slot id in run order; a bare action is a one-step flow. null: the id names no action. */
function itemsOf(id: string, definition: AppDefinition | null | undefined): Item[] | null {
    const actions = definition?.actions && typeof definition.actions === 'object' ? definition.actions : {};
    const action = Object.hasOwn(actions, id) ? (actions[id] as AppAction | null) : null;
    if (!action || typeof action !== 'object') return null;
    if (action.kind !== 'sequence') return [action as ActionStep, ...successSteps(action)];
    return (Array.isArray(action.steps) ? action.steps : []).filter((s): s is ActionStep => !!s && typeof s === 'object');
}

/** Steps in a list with the ones nested in them, the count the step ceiling uses (server/appStudio/actionStepCounts.js). */
function countSteps(steps: unknown): number {
    if (!Array.isArray(steps)) return 0;
    let n = 0;
    for (const step of steps) {
        n += 1;
        if (step && typeof step === 'object') for (const branch of childStepLists(step) as unknown[][]) n += countSteps(branch);
    }
    return n;
}

/** "a", "a and b", "a, b and c": the joiners are dictionary entries, so each language keeps its own punctuation. */
function joinList(parts: string[], t: TranslateFn): string {
    if (parts.length === 1) return parts[0];
    if (parts.length === 2) return t(`${NS}.join_two`, '{a} and {b}', { a: parts[0], b: parts[1] });
    const head = parts.slice(1, -1).reduce(
        (list, next) => t(`${NS}.join_head`, '{list}, {next}', { list, next }),
        parts[0],
    );
    return t(`${NS}.join_many`, '{head} and {last}', { head, last: parts[parts.length - 1] });
}

/** "a, b, c, and 6 more steps": a tail never rides on the "and" of a list that already has one. */
function joinWithTail(parts: string[], tail: string, t: TranslateFn): string {
    const head = parts.slice(1).reduce((list, next) => t(`${NS}.join_head`, '{list}, {next}', { list, next }), parts[0]);
    return t(`${NS}.join_tail`, '{head}, and {tail}', { head, tail });
}

function moreSteps(count: number, t: TranslateFn): string {
    return count === 1
        ? t(`${NS}.more_step_one`, '1 more step')
        : t(`${NS}.more_steps`, '{count} more steps', { count });
}

/** The first letter in capitals; the rest of the clause is already the dictionary's wording. */
function sentenceCase(text: string): string {
    return text.charAt(0).toLocaleUpperCase() + text.slice(1);
}

/**
 * The sentence for the actions of one slot (one id, or the ids of a slot that runs several in
 * order), read against `definition`. `state` says what the sentence is: nothing wired yet
 * (`empty`), one thing (`single`), several things (`flow`), or a slot pointing at an action that
 * no longer exists (`missing`).
 */
export function describeEffect(
    actionIds: unknown,
    definition: AppDefinition | null | undefined,
    opts: EffectOptions,
): EffectDescription {
    const { t } = opts;
    const ids = slotIds(actionIds);
    if (ids.length === 0) return { text: t(`${NS}.nothing_yet`, 'Nothing happens yet'), state: 'empty' };

    const lists = ids.map((id) => itemsOf(id, definition));
    if (lists.every((list) => list === null)) {
        return { text: t(`${NS}.missing_action`, 'Points at an action that no longer exists'), state: 'missing' };
    }
    // An id with no action inside several still shows as a clause, so the break is not hidden by its neighbours.
    const items: Item[] = lists.flatMap((list) => list ?? [null]);
    if (items.length === 0) return { text: t(`${NS}.nothing_yet`, 'Nothing happens yet'), state: 'empty' };

    const ctx: PhraseContext = { t, definition, titleFor: opts.titleFor, tableName: opts.tableName };
    const { shown, rest } = pickClauses(items);
    const clauses = shown.map((item) => (
        item ? stepPhrase(item, ctx) : t(`${NS}.missing_clause`, 'points at an action that no longer exists')
    ));
    const more = rest.reduce((n: number, item) => n + (item ? countSteps([item]) : 1), 0);
    const body = more > 0 ? joinWithTail(clauses, moreSteps(more, t), t) : joinList(clauses, t);
    const text = t(`${NS}.sentence`, '{text}.', { text: sentenceCase(body) });
    return { text, state: items.length === 1 ? 'single' : 'flow' };
}

/** The event slot's own name, in the middle of a sentence: "when it is clicked". */
export function eventPhrase(t: TranslateFn, event: string): string {
    switch (event) {
        case 'onClick': return t(`${NS}.event_on_click`, 'when it is clicked');
        case 'onSubmit': return t(`${NS}.event_on_submit`, 'when it is submitted');
        case 'onRowClick': return t(`${NS}.event_on_row_click`, 'when a row is clicked');
        case 'onRowSelect': return t(`${NS}.event_on_row_select`, 'when a row is selected');
        case 'onCardMove': return t(`${NS}.event_on_card_move`, 'when a card is moved');
        case 'onChange': return t(`${NS}.event_on_change`, 'when it changes');
        case 'onDecided': return t(`${NS}.event_on_decided`, 'when a decision is made');
        case 'onAttachmentClick': return t(`${NS}.event_on_attachment_click`, 'when an attachment is clicked');
        // A slot with no wording of its own: the sentence-start wording, in lower case, still reads.
        default: return eventText(t, event).toLocaleLowerCase();
    }
}

/** "When clicked: Adds a row, emails the manager and opens the Thanks screen." for the screens that show the event too. */
export function describeEffectLine(
    event: string,
    actionIds: unknown,
    definition: AppDefinition | null | undefined,
    opts: EffectOptions,
): EffectDescription {
    const effect = describeEffect(actionIds, definition, opts);
    // The same pairing the canvas marks use, so one sentence is one key.
    const text = opts.t('app_studio.canvas.mark_event', '{event}: {what}', { event: eventText(opts.t, event), what: effect.text });
    return { text, state: effect.state };
}

/** What "Change with AI" needs to name the place it was pressed on. */
export interface ChangePromptTarget {
    /** The component type ("button"). */
    type: string;
    label: string;
    nodeId: string;
    /** The slot name ("onClick"). */
    event: string;
    /** The event as a phrase already, for a place with no slot name (the events of a custom design). */
    eventPhrase?: string;
}

/**
 * The opening of the message "Change with AI" puts in the chat; the author finishes it with what
 * they want. A slot with an action says what it does now and names the action, an empty one only
 * names the place.
 */
export function buildChangePrompt(
    t: TranslateFn,
    target: ChangePromptTarget,
    current: { sentence: string; actionId: string } | null,
): string {
    const base = { type: target.type, label: target.label, nodeId: target.nodeId, event: target.eventPhrase ?? eventPhrase(t, target.event) };
    if (!current) {
        return t(`${NS}.prompt_unwired`, 'On the {type} “{label}” (id {nodeId}), set what happens {event}. I want it to ', base);
    }
    return t(
        `${NS}.prompt_wired`,
        'On the {type} “{label}” (id {nodeId}), change what happens {event} (now: “{sentence}”, action {actionId}). I want it to ',
        { ...base, ...current },
    );
}

/** The same for app-level automatic behaviour (a timer, a watcher, a server trigger), which sits on no component. */
export function buildAutomaticChangePrompt(t: TranslateFn, current: { sentence: string; actionId: string }): string {
    return t(`${NS}.prompt_automatic`, 'Change the automatic behaviour “{sentence}” (action {actionId}). I want it to ', current);
}
