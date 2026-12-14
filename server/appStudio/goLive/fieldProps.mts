/**
 * The props of a component that name a field by its key, each with the binding prop whose table the
 * field belongs to: a board's `titleKey` names a field of its `source`, a thread's `eventsBodyField`
 * one of its `eventsSource`, an option list's `optionValueKey` one of `optionsFrom`. The props come
 * from the component's spec (componentSpecs: a string prop called `…Key` or `…Field`, and a list
 * prop whose items carry `key` or `field`); which binding each belongs to is the spec's main
 * binding unless PROP_SOURCES says otherwise. A prop that names no field (a key of an attachment
 * object, the key a selected row is kept under) is listed there as null.
 *
 * Used by ./fieldSlots.mts. Pure.
 */

import { createRequire } from 'node:module';
import { isObject, listOf, textOf } from './defWalk.mts';
import type { Obj } from './defWalk.mts';

const nodeRequire = createRequire(import.meta.url);

type PropSpec = { type?: string; itemShape?: Obj; default?: unknown };
type ComponentSpec = { props?: Record<string, PropSpec> };

const specOf = (type: string): ComponentSpec | null => {
    const { getSpec } = nodeRequire('../componentSpecs') as { getSpec: (t: string) => ComponentSpec | null };
    return getSpec(type);
};

/**
 * Per component type, the field-naming props whose fields are not of the main binding: the binding
 * prop (or props) they belong to, `@tableId` for the table a plain `tableId` prop names, or null
 * for a prop that names no field of a table.
 */
const PROP_SOURCES: Readonly<Record<string, Readonly<Record<string, readonly string[] | null>>>> = Object.freeze({
    list: {
        peekMatchKey: ['peekSource'], peekTitleKey: ['peekSource'], peekTextKey: ['peekSource'], peekGroupKey: ['peekSource'], peekCountKey: ['peekSource'],
        selectedDetailKey: null,
    },
    input_textarea: { snippetKey: ['snippets'] },
    input_select: { optionValueKey: ['optionsFrom'], optionLabelKey: ['optionsFrom'] },
    message_thread: {
        // Without attachmentsSource the label names a key of the attachment objects on the row.
        attachmentLabelKey: ['attachmentsSource'], attachmentFileKey: ['attachmentsSource'], inlineContentIdKey: ['attachmentsSource'],
        // The id both the message row and the attachment row carry.
        attachmentMatchKey: ['source', 'attachmentsSource'],
        eventsBodyField: ['eventsSource'], eventsTimestampField: ['eventsSource'],
        // A key of the citation objects of a row.
        citationLabelKey: null,
    },
    input_relation: { displayField: ['@tableId'] },
    resource_planner: {
        resourceKey: ['resources'], nameKey: ['resources'], subtitleKey: ['resources'],
        capacityKey: ['resources'], availabilityKey: ['resources'],
    },
});

// The operation views can use a conventional field if it exists. An explicit mapping,
// or a field that existed on the published model, still participates in rename and rollback.
const OPTIONAL_DEFAULTS: Readonly<Record<string, readonly string[]>> = {
    estimate_sheet: ['groupKey', 'subgroupKey', 'unitKey'],
    resource_planner: ['startKey', 'detailKey', 'toneKey', 'subtitleKey'],
    work_queue: ['detailKey', 'descriptionKey', 'priorityKey', 'assigneeKey', 'dueKey', 'toneKey'],
};

function isOptionalDefault(type: string, prop: string, value: string, spec: PropSpec): boolean {
    return value === spec.default && Object.hasOwn(OPTIONAL_DEFAULTS, type) && OPTIONAL_DEFAULTS[type].includes(prop);
}

/** Props called …Key or …Field that never name a field (a reset counter, a lock, a thread id). */
const NOT_A_FIELD = new Set(['resetKey', 'lockKey', 'threadKey', 'replyToThreadKey']);

const FIELD_PROP = /^[a-z][A-Za-z]*(Key|Field)$/;

/** Where the main binding of a component sits when its spec has more than one: the first present. */
const MAIN_FIRST = ['source', 'data', 'records'];

/**
 * One place a component names a field: the value, the binding props it belongs to (`all`: each of
 * them; else the first the node has), and how to write another key there.
 */
export type PropRef = { value: string; sources: readonly string[]; all: boolean; path: string; computed: boolean; optionalDefault?: boolean; set: (key: string) => void };

function mainSources(spec: ComponentSpec, type: string): string[] {
    const own = PROP_SOURCES[type] ?? {};
    const taken = new Set(Object.values(own).flatMap((v) => (v ? [...v] : [])));
    const bindings = Object.entries(spec.props ?? {}).filter(([, p]) => p?.type === 'binding').map(([k]) => k).filter((k) => !taken.has(k));
    return [...new Set([...MAIN_FIRST, ...bindings])];
}

function sourcesOf(type: string, prop: string, main: readonly string[]): { sources: readonly string[]; all: boolean } | null {
    const own = PROP_SOURCES[type];
    if (own && Object.hasOwn(own, prop)) return own[prop] ? { sources: own[prop] as readonly string[], all: true } : null;
    return NOT_A_FIELD.has(prop) ? null : { sources: main, all: false };
}

/** The entries of a list prop that name a field: `field` (or else `key`), and a column's labelFrom and toneFrom. */
function listRefs(list: unknown[], prop: string, sources: readonly string[]): PropRef[] {
    const out: PropRef[] = [];
    list.forEach((entry, i) => {
        if (!isObject(entry)) return;
        const slot = textOf(entry.field) ? 'field' : (textOf(entry.key) ? 'key' : null);
        // A computed column carries its own value: its key is a name, not a field, unless it is one (fieldSlots checks).
        if (slot) out.push({ value: textOf(entry[slot]), sources, all: false, path: `props.${prop}[${i}].${slot}`, computed: entry.value !== undefined, set: (k) => { entry[slot] = k; } });
        for (const extra of ['labelFrom', 'toneFrom']) {
            if (textOf(entry[extra])) out.push({ value: textOf(entry[extra]), sources, all: false, path: `props.${prop}[${i}].${extra}`, computed: false, set: (k) => { entry[extra] = k; } });
        }
    });
    return out;
}

/**
 * Every prop of a node that names a field, with the binding props it may belong to (see the
 * header). A component type without a spec names none.
 */
export function propRefsOf(type: string, props: Obj): PropRef[] {
    const spec = specOf(type);
    if (!spec) return [];
    const main = mainSources(spec, type);
    const out: PropRef[] = [];
    for (const [prop, p] of Object.entries(spec.props ?? {})) {
        const value = props[prop];
        if (p?.type === 'string' && FIELD_PROP.test(prop) && typeof value === 'string' && value) {
            const from = sourcesOf(type, prop, main);
            if (from) out.push({
                value, ...from, path: `props.${prop}`, computed: false,
                optionalDefault: isOptionalDefault(type, prop, value, p), set: (k) => { props[prop] = k; },
            });
        } else if (p?.type === 'list' && isObject(p.itemShape) && (p.itemShape.key || p.itemShape.field)) {
            out.push(...listRefs(listOf(value), prop, main));
        }
    }
    return out;
}
