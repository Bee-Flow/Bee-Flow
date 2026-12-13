import type { TranslateFn, TranslateParams } from '../../../../../hooks/useTranslation';
import { operationEvent } from '../inspector/operationEvents';
import { describeAction } from '../inspector/actionLabels';
import type { AppAction, AppDefinition, AppNode } from '../inspector/appDefinition';
import { NODE_EVENTS } from '../state/definitionOps';

/** automation id → its title, or null when it has none. */
export type TitleFor = (automationId: string | null | undefined) => string | null;

/** describeAction, as its header describes it: its `= null` default is all TypeScript reads of titleFor. */
type DescribeActionFn = (id: string, action: AppAction, definition: AppDefinition | null | undefined, titleFor?: TitleFor | null, t?: TranslateFn) => string;

/** The badge to draw for one mark. */
type LogicMarkKind = 'action' | 'visibility' | 'enablement' | 'validation' | 'computed';

/** One thing a component does, in a sentence. */
export interface LogicSummaryMark {
    key: string;
    kind: LogicMarkKind;
    text: string;
    event?: string;
    actionId?: string;
    actionKind?: string | null;
    actionTitle?: string | null;
}

/** A logic mark with the screen and component it sits on. */
export interface LocatedLogicMark {
    screenId: string | undefined;
    screenName: string;
    nodeId: string;
    nodeType: string | undefined;
    mark: LogicSummaryMark;
}

/**
 * What logic a component carries, in a sentence each.
 *
 * The canvas drew components and nothing else. A screen with a dozen of them
 * gave no clue which button does something when clicked, which field refuses a
 * bad value, which card is hidden from most people — you found out by selecting
 * each one in turn and opening three inspector accordions. For a builder who
 * cannot read the definition JSON, "what does what" was answerable only by
 * exhaustive clicking, and a rule attached to the wrong component was invisible
 * until somebody used the app.
 *
 * → [{ key, kind, text }], most important first. Empty when a node is plain,
 * which is most of them — the marks have to stay rare enough to mean something.
 *
 * `kind` is the badge to draw: 'action' | 'visibility' | 'enablement' |
 * 'validation' | 'computed'. `text` is the whole explanation, already in the
 * author's language (describeAction does the naming), so a tooltip needs no
 * further assembly.
 */

/**
 * The stand-in for t() when a caller has none: `countLogicMarks` only counts
 * marks, and the unit tests call this module straight. Same contract as
 * useTranslation's `t(key, english, params)` — it hands back the English and
 * fills the {placeholders} in, so a summary reads exactly as it did before
 * this module learned to translate.
 */
const EN_ONLY = (key: string | undefined, en: string, params?: TranslateParams): string => (params && typeof params === 'object'
    ? Object.entries(params).reduce(
        (out, [k, v]) => out.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v)),
        String(en),
    )
    : en);

/**
 * The event slots, in the words a person reads them in. The wordings are the
 * inspector's own (`app_studio.inspector.when_*`) — the same sentence in two
 * places is one key, not two. Exported for the same reason: the Logic tab
 * (editor/logicRows.js) heads its "When" column with these exact sentences,
 * and a second copy of the switch is a third answer waiting to drift.
 *
 * `onChange` is in NODE_EVENTS like the other five (state/definitionOps.js),
 * so the `default` arm is not a theoretical branch — it printed the raw
 * JavaScript property name, `onChange`, into a sentence a builder reads. It
 * was left out on the grounds that it "never had a wording here", but the
 * wording exists one module over and is already in both dictionaries, so the
 * choice was between a word and an identifier rather than between two words.
 * `default` now covers only a slot that does not exist yet, which is the only
 * thing it should ever have covered.
 */
export function eventText(t: TranslateFn, event: string, type?: string): string {
    const specific = operationEvent(t, type, event);
    if (specific) return specific;
    switch (event) {
        case 'onClick': return t('app_studio.inspector.when_clicked', 'When clicked');
        case 'onSubmit': return t('app_studio.inspector.when_submitted', 'When submitted');
        case 'onRowClick': return t('app_studio.inspector.when_row_clicked', 'When a row is clicked');
        case 'onRowSelect': return t('app_studio.inspector.when_row_selected', 'When a row is selected');
        case 'onCardMove': return t('app_studio.inspector.when_card_moved', 'When a card is moved');
        case 'onChange': return t('app_studio.inspector.when_changed', 'When it changes');
        // The slot of approval_list. The key already stood in both dictionaries and was read only by ActionsSection;
        // without this arm the `default` below put the raw identifier "onDecided" into a sentence that a builder reads.
        case 'onDecided': return t('app_studio.inspector.when_decided', 'When a decision is made');
        case 'onAttachmentClick': return t('app_studio.inspector.when_attachment_clicked', 'When an attachment is clicked');
        // A slot added to NODE_EVENTS and not to this switch. The raw name is
        // wrong but it is at least the truth; silence would hide the wiring.
        default: return event;
    }
}

/** The expression behind a boolean|formula flag (legacy bare strings included). */
function exprOf(flag: unknown): string {
    if (typeof flag === 'string') return flag;
    if (flag && typeof flag === 'object') return (flag as { expr?: string }).expr || '';
    return '';
}

/** Cap an expression so a badge tooltip stays one readable line. */
function short(expr: unknown, max = 60): string {
    const s = String(expr || '').replace(/\s+/g, ' ').trim();
    return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

export default function nodeLogicSummary(node: AppNode | null | undefined, definition: AppDefinition | null | undefined, titleFor: TitleFor | null = null, t: TranslateFn = EN_ONLY): LogicSummaryMark[] {
    if (!node || typeof node !== 'object') return [];
    const marks: LogicSummaryMark[] = [];
    const actions = (definition?.actions && typeof definition.actions === 'object') ? definition.actions : {};

    // What happens when someone uses it. First, because it is the question
    // asked most often and the one the canvas was least able to answer.
    for (const event of NODE_EVENTS) {
        const actionId = node[event];
        if (!actionId || typeof actionId !== 'string') continue;
        const action = actions[actionId];
        const what = action
            ? (describeAction as DescribeActionFn)(actionId, action, definition, titleFor, t)
            // A slot pointing at an action that is not there is a real break —
            // validate.js rejects it on the next save — so say so rather than
            // drawing a badge that claims something happens.
            : t('app_studio.canvas.mark_missing_action', 'points at an action that no longer exists');
        marks.push({
            key: `${event}:${actionId}`,
            kind: 'action',
            text: t('app_studio.canvas.mark_event', '{event}: {what}', { event: eventText(t, event, node.type), what }),
            // The canvas pill ("start automation · Offerte berekenen", Studio
            // artboard 1b) needs to know WHICH kind of action sits behind the
            // event, and the automation's own title when there is one. Extra
            // fields, so every reader of `text` stays untouched.
            event,
            actionId,
            actionKind: action?.kind || null,
            actionTitle: action?.kind === 'run_automation' && typeof titleFor === 'function'
                ? (titleFor(action.automationId) || null)
                : null,
        });
    }

    const visibleWhen = exprOf(node.visibleWhen);
    if (visibleWhen) {
        marks.push({
            key: 'visibleWhen',
            kind: 'visibility',
            text: t('app_studio.canvas.mark_visible_when', 'Only shown when {expr}', { expr: short(visibleWhen) }),
        });
    } else if (node.visible === false) {
        marks.push({
            key: 'visible',
            kind: 'visibility',
            text: t('app_studio.canvas.mark_hidden', 'Hidden in the running app'),
        });
    }

    const enabledWhen = exprOf(node.enabledWhen);
    if (enabledWhen) {
        marks.push({
            key: 'enabledWhen',
            kind: 'enablement',
            text: t('app_studio.canvas.mark_enabled_when', 'Only usable when {expr}', { expr: short(enabledWhen) }),
        });
    }

    const rules = Array.isArray(node.validations) ? node.validations.filter(Boolean) : [];
    if (rules.length) {
        marks.push({
            key: 'validations',
            kind: 'validation',
            // The ternary goes around the KEY, never around a piece of the
            // sentence — English grammar baked into JavaScript is the one
            // plural shape no translation can do anything with.
            text: rules.length === 1
                ? t('app_studio.canvas.mark_validations', 'Checks {n} rule before submitting', { n: rules.length })
                : t('app_studio.canvas.mark_validations_plural', 'Checks {n} rules before submitting', { n: rules.length }),
        });
    }

    const computed = (node.computed && typeof node.computed === 'object') ? Object.keys(node.computed) : [];
    if (computed.length) {
        marks.push({
            key: 'computed',
            kind: 'computed',
            text: t('app_studio.canvas.mark_computed', 'Works out {list} while the app runs', { list: computed.join(', ') }),
        });
    }

    return marks;
}

/**
 * Does this node, or anything inside it, carry logic?
 *
 * A container's own badge would otherwise say "plain" while every button in it
 * has an action — and a collapsed or scrolled-away child is exactly the one
 * somebody loses track of.
 */
export function subtreeHasLogic(node: AppNode | null | undefined, definition: AppDefinition | null | undefined): boolean {
    if (!node) return false;
    if (nodeLogicSummary(node, definition).length) return true;
    return (Array.isArray(node.children) ? node.children : [])
        .some((child) => subtreeHasLogic(child, definition));
}

/**
 * How many pieces of logic an app carries, over every screen: every event slot that points at an action, on
 * every node of every screen (containers included). Rules that only shape a component (visibility, validation,
 * computed) are not "logic you wired", so they do not count.
 *
 * NO LONGER the badge of the "Logic n" segment. That number has come from `editor/logicRows.countWiredLogic`
 * since the Logic tab, which counts the same rows as the table below it — including the six action surfaces
 * that this function does not know. Two counters for the same segment is exactly the drift that made that
 * number unreliable; what remains here is the event count, and it is also called that.
 */
export function countLogicMarks(definition: AppDefinition | null | undefined): number {
    let n = 0;
    const walk = (node: AppNode | null | undefined): void => {
        if (!node || typeof node !== 'object') return;
        n += nodeLogicSummary(node, definition).filter((m) => m.kind === 'action').length;
        for (const child of Array.isArray(node.children) ? node.children : []) walk(child);
    };
    for (const screen of Array.isArray(definition?.screens) ? definition.screens : []) {
        for (const section of Array.isArray(screen?.sections) ? screen.sections : []) {
            for (const child of Array.isArray(section?.children) ? section.children : []) walk(child);
        }
    }
    return n;
}

/**
 * Every logic mark in the app with the screen and component it sits on.
 * → [{ screenId, screenName, nodeId, nodeType, mark }]
 *
 * Was the source of the Logic view; that role has moved to editor/logicRows.js, which ALSO counts the unwired
 * slots and the six action surfaces. What is here is the localised variant of nodeLogicSummary — the same marks,
 * with screen and component added — and it remains the shape a reader wants who needs to know only the WIRED
 * logic.
 */
export function collectLogicMarks(definition: AppDefinition | null | undefined, titleFor: TitleFor | null = null, t: TranslateFn = EN_ONLY): LocatedLogicMark[] {
    const rows: LocatedLogicMark[] = [];
    const walk = (node: AppNode | null | undefined, screen: { id?: string; name?: string }): void => {
        if (!node || typeof node !== 'object') return;
        for (const mark of nodeLogicSummary(node, definition, titleFor, t)) {
            rows.push({ screenId: screen.id, screenName: screen.name || '', nodeId: node.id, nodeType: node.type, mark });
        }
        for (const child of Array.isArray(node.children) ? node.children : []) walk(child, screen);
    };
    for (const screen of Array.isArray(definition?.screens) ? definition.screens : []) {
        for (const section of Array.isArray(screen?.sections) ? screen.sections : []) {
            for (const child of Array.isArray(section?.children) ? section.children : []) walk(child, screen);
        }
    }
    return rows;
}
