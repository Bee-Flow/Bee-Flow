/**
 * App Studio — the catalogue's `since` marks, and the schema-version questions
 * the server asks with them.
 *
 * Everything added to the catalogue after the frozen base carries a numeric
 * `since` on its own entry:
 *
 *   COMPONENT_SPECS[type].since                    a component type
 *   COMPONENT_SPECS[type].props[name].since        a prop added to an existing type
 *   COMPONENT_SPECS[type].props[name].valuesSince  { [value]: n }, an enum value added later
 *   STYLE_KNOBS[knob].since / .valuesSince         a style knob, an enum value added later
 *   STEP_SPECS[kind].since, ACTION_SPECS[kind].since
 *   BINDING_KIND_SINCE[kind]                       (BINDING_KINDS is a list of names)
 *   definitionKeys/<key>.js `since`                a top-level key
 *   STEP_SPECS[kind].fields[name].since / .valuesSince    a field added to an existing step kind
 *   ACTION_SPECS[kind].fields[name].since / .valuesSince  the same for an action kind
 *   STEP_SPECS[kind].fields[name].itemSince                { [key]: n }, a key added to the items of a list field
 *                                                  of a base step (a switch case's `when`)
 *   …props[name].itemShape[key].since / .valuesSince      a key of the items of a list prop
 *                                                  (and of a list nested in those items)
 *   COMPONENT_SPECS[type].eventsSince              { [event]: n }, an event an existing type newly fires
 *   COMPONENT_SPECS[type].childrenSince            n, a type that became a slot container (its children)
 *   SCREEN_SPEC[key].since / .valuesSince          a screen key, an enum value of one
 *   THEME_SPEC[key] / DESIGN_SPEC[key] .since / .valuesSince   a theme or design key, a value
 *   componentSpecs/keys/<family>/<key>.js          a section, node, nav, nav-group or variable key, a
 *                                                  knob newly allowed on sections (keyMarks.js)
 *   core/dataEngine/dataModel/vocabularySince.js   a filter operator, an aggregate function,
 *                                                  a date bucket (query vocabulary in a binding)
 *   componentSpecs/keys/binding/<key>.js           a key a record, records, aggregate or dataset
 *                                                  binding newly takes (queryMarks.js)
 *   componentSpecs/keys/queryShape/<key>.<name>.js a form the value under a key of a read newly
 *                                                  takes: a predicate, or a key of a groupBy entry
 *
 * An input mapping kind added after the base (`formula`) is read by schemaSinceMappings.mts.
 *
 * Two VALUE forms have a version too. `token:<name>` in a colour knob (designTokens.mts). And `asset:<id>`, an uploaded file of the app, accepted in
 * props and design keys that took only an https URL before (appAssets.mts ASSET_REF_SINCE).
 * So does a list of action ids in a component event slot (shared/appDefinition/
 * clientTriggers.mjs ACTION_LIST_SINCE): a slot held one id before schema 3.
 * And `sid`, the stable id of a sequence step (stepIds.mts STEP_ID_SINCE, schema 4), and a trigger
 * of a kind added later: every trigger needs at least its kind's `since` (triggers/triggerKinds.mts).
 *
 * An entry without `since` belongs to the base. The walk itself is the pure
 * shared/appDefinition/schemaVersion.mjs; this module builds its index from the
 * live catalogue and binds it.
 */

import { createRequire } from 'node:module';
import {
    SCHEMA_VERSION_BASE,
    KEY_FAMILIES,
    QUERY_FAMILY,
    emptySinceIndex,
    requiredSchemaVersion as requiredWithIndex,
} from '../shared/appDefinition/schemaVersion.mjs';
import { isNewerSchemaVersion, envelopeVersionForRequired, supportedEnvelopeVersions } from '../shared/appDefinition/schemaEnvelope.mjs';
import { definitionKeys } from './definitionKeyRegistry.mts';
import { ASSET_REF_SINCE, hasAssetRef } from './appAssets.mts';
import { ACTION_LIST_SINCE, hasActionListSlot } from '../shared/appDefinition/clientTriggers.mjs';
import { mappingKindSince } from './schemaSinceMappings.mts';
import { hasStyleTokenRef } from './designTokens.mts';
import { STEP_ID_SINCE, hasStepIds } from './stepIds.mts';
import { triggerKind } from './triggers/triggerKinds.mts';
import type { DefinitionKeyEntry } from './definitionKeyRegistry.mts';

type SinceMap = Record<string, number>;
type SinceIndex = ReturnType<typeof emptySinceIndex>;
type ShapeTests = Record<string, Record<string, (value: unknown) => boolean>>;
type QueryMark = { since: number; kinds?: readonly string[]; holds?: string; uses?: (value: unknown) => boolean };
type ShapeMarks = SinceIndex['itemShapes'][string][string];
type Spec = { since?: unknown; valuesSince?: unknown; eventsSince?: unknown; childrenSince?: unknown; props?: Record<string, Spec>; fields?: Record<string, Spec>; itemShape?: Record<string, Spec> };
type SpecTable = Record<string, Spec>;
type KeyFamily = typeof KEY_FAMILIES[number];

export interface Catalogue {
    componentSpecs?: SpecTable;
    styleKnobs?: SpecTable;
    stepSpecs?: SpecTable;
    actionSpecs?: SpecTable;
    bindingKindSince?: Record<string, unknown>;
    definitionKeys?: Pick<DefinitionKeyEntry, 'key' | 'since'>[];
    /** Per family of schemaVersion.mjs KEY_FAMILIES: the table whose entries carry `since` / `valuesSince`. */
    keyTables?: Partial<Record<KeyFamily, SpecTable>>;
    /** The query vocabulary: `{ op: { <operator>: n }, fn: { <function>: n }, bucket: { <bucket>: n } }`. */
    queryValuesSince?: Record<string, unknown>;
    /** componentSpecs/keys/binding: key → mark (`since`, `kinds`, `holds`). */
    bindingKeyMarks?: Readonly<Record<string, QueryMark>>;
    /** componentSpecs/keys/queryShape: `<key>.<name>` → mark (`since`, the predicate). */
    queryShapeMarks?: Readonly<Record<string, QueryMark>>;
}

const nodeRequire = createRequire(import.meta.url);
const specs = nodeRequire('./componentSpecs.js') as {
    SCHEMA_VERSION_CURRENT: number;
    COMPONENT_SPECS: SpecTable;
    STYLE_KNOBS: SpecTable;
    STEP_SPECS: SpecTable;
    ACTION_SPECS: SpecTable;
    BINDING_KIND_SINCE: Record<string, unknown>;
    SCREEN_SPEC: SpecTable;
    THEME_SPEC: SpecTable;
    DESIGN_SPEC: SpecTable;
    EVENT_NAMES: readonly string[];
    KEY_MARKS: Record<'section' | 'sectionStyle' | 'node' | 'nav' | 'navGroup' | 'variable' | 'codePin' | 'codeComponent' | 'codeCapability', SpecTable> & Record<'binding' | 'queryShape', Record<string, QueryMark>>;
};
const queryMarks = nodeRequire('./componentSpecs/queryMarks.js') as {
    bindingKeysSince: (marks: Catalogue['bindingKeyMarks']) => Record<string, SinceMap>;
    queryShapeIndex: (shapes: Catalogue['queryShapeMarks'], bindings: Catalogue['bindingKeyMarks']) => { since: Record<string, SinceMap>; tests: ShapeTests };
};
const { QUERY_VALUES_SINCE } = nodeRequire('../core/dataEngine/dataModel/vocabularySince.js') as { QUERY_VALUES_SINCE: Record<string, unknown> };
const { HttpError } = nodeRequire('../core/http/errors.js') as {
    HttpError: new (status: number, code: string, message: string) => Error;
};

/** The schema version a `token:<name>` value in a colour knob needs (designTokens.mts). */
const TOKEN_REF_SINCE = 3;

/** The code a refusal carries, in canonicalize's `refused` and in a 422 body. */
export const SCHEMA_NEWER = 'schema_newer';

/** A `since` above the base, or 0. */
function above(since: unknown): number {
    return typeof since === 'number' && Number.isInteger(since) && since > SCHEMA_VERSION_BASE ? since : 0;
}

function valuesAbove(valuesSince: unknown): SinceMap | null {
    if (!valuesSince || typeof valuesSince !== 'object' || Array.isArray(valuesSince)) return null;
    const out: SinceMap = Object.create(null);
    for (const [value, since] of Object.entries(valuesSince)) {
        if (above(since)) out[value] = above(since);
    }
    return Object.keys(out).length ? out : null;
}

/** Fill `keys` and `values` from one spec table (types, knobs or props). */
function readTable(table: SpecTable | undefined, keys: SinceMap, values: Record<string, SinceMap>): void {
    for (const [name, spec] of Object.entries(table || {})) {
        if (!spec || typeof spec !== 'object') continue;
        if (above(spec.since)) keys[name] = above(spec.since);
        const perValue = valuesAbove(spec.valuesSince);
        if (perValue) values[name] = perValue;
    }
}

/**
 * Fill `intoKeys[owner]` and `intoValues[owner]` from one table, leaving `owner` out of a
 * group it has nothing in (an empty index answers the base without a walk).
 */
function readOwned(owner: string, table: SpecTable | undefined, intoKeys: Record<string, SinceMap>, intoValues: Record<string, Record<string, SinceMap>>): void {
    const keys: SinceMap = Object.create(null);
    const values: Record<string, SinceMap> = Object.create(null);
    readTable(table, keys, values);
    if (Object.keys(keys).length) intoKeys[owner] = keys;
    if (Object.keys(values).length) intoValues[owner] = values;
}

/** The marks of one item shape (and of the lists nested in it), or null when it has none. */
function shapeMarks(itemShape: Record<string, Spec> | undefined, depth = 0): ShapeMarks | null {
    if (!itemShape || typeof itemShape !== 'object' || depth > 4) return null;
    const keys: Record<string, SinceMap> = Object.create(null);
    const values: Record<string, Record<string, SinceMap>> = Object.create(null);
    readOwned('own', itemShape, keys, values);
    const items: Record<string, ShapeMarks> = Object.create(null);
    for (const [key, spec] of Object.entries(itemShape)) {
        const nested = spec && typeof spec === 'object' ? shapeMarks(spec.itemShape, depth + 1) : null;
        if (nested) items[key] = nested;
    }
    const marks: ShapeMarks = {};
    if (keys.own) marks.keys = keys.own;
    if (values.own) marks.values = values.own;
    if (Object.keys(items).length) marks.items = items;
    return Object.keys(marks).length ? marks : null;
}

function readComponents(table: SpecTable | undefined, index: SinceIndex): void {
    for (const [type, spec] of Object.entries(table || {})) {
        if (!spec || typeof spec !== 'object') continue;
        if (above(spec.since)) index.componentTypes[type] = above(spec.since);
        readOwned(type, spec.props, index.props, index.propValues);
        const shapes: Record<string, ShapeMarks> = Object.create(null);
        for (const [prop, propSpec] of Object.entries(spec.props || {})) {
            const marks = propSpec && typeof propSpec === 'object' ? shapeMarks(propSpec.itemShape) : null;
            if (marks) shapes[prop] = marks;
        }
        if (Object.keys(shapes).length) index.itemShapes[type] = shapes;
        const events = valuesAbove(spec.eventsSince);
        // A type that became a slot container later: a node of it holding children (componentSpecs/itemTemplates.js).
        const children = above(spec.childrenSince);
        if (events || children) index.typeNodeKeys[type] = { ...events, ...(children ? { children } : null) };
    }
}

/** The keys added to the items of a list field of a base step (`itemSince: { when: 3 }` on the field), per field. */
function readItemKeys(kind: string, fields: Record<string, Spec> | undefined, into: Record<string, Record<string, SinceMap>>): void {
    const perField: Record<string, SinceMap> = Object.create(null);
    for (const [name, spec] of Object.entries(fields || {})) {
        const keys = spec && typeof spec === 'object' ? valuesAbove((spec as { itemSince?: unknown }).itemSince) : null;
        if (keys) perField[name] = keys;
    }
    if (Object.keys(perField).length) into[kind] = perField;
}

/** Step or action kinds: the kind itself, and the fields added to a kind. */
function readKinds(table: SpecTable | undefined, kinds: SinceMap, fields: Record<string, SinceMap>, fieldValues: Record<string, Record<string, SinceMap>>, itemKeys?: Record<string, Record<string, SinceMap>>): void {
    readTable(table, kinds, Object.create(null));
    for (const [kind, spec] of Object.entries(table || {})) {
        if (!spec || typeof spec !== 'object') continue;
        readOwned(kind, spec.fields, fields, fieldValues);
        if (itemKeys) readItemKeys(kind, spec.fields, itemKeys);
    }
}

/** The since index of a catalogue: only what is marked above the base. */
export function buildSinceIndex(catalogue: Catalogue): SinceIndex {
    const index = emptySinceIndex();
    readComponents(catalogue.componentSpecs, index);
    readTable(catalogue.styleKnobs, index.styleKnobs, index.styleValues);
    readKinds(catalogue.stepSpecs, index.stepKinds, index.stepFields, index.stepFieldValues, index.stepItemKeys);
    readKinds(catalogue.actionSpecs, index.actionKinds, index.actionFields, index.actionFieldValues);
    for (const [kind, since] of Object.entries(catalogue.bindingKindSince || {})) {
        if (above(since)) index.bindingKinds[kind] = above(since);
    }
    for (const entry of catalogue.definitionKeys || []) {
        if (above(entry.since)) index.topLevelKeys[entry.key] = above(entry.since);
    }
    for (const family of KEY_FAMILIES) readOwned(family, catalogue.keyTables?.[family], index.keys, index.values);
    const query: Record<string, SinceMap> = Object.create(null);
    for (const [key, marks] of Object.entries(catalogue.queryValuesSince || {})) {
        const perValue = valuesAbove(marks);
        if (perValue) query[key] = perValue;
    }
    if (Object.keys(query).length) index.values[QUERY_FAMILY] = query;
    readQueryMarks(queryMarks.bindingKeysSince(catalogue.bindingKeyMarks), index.bindingKeys);
    readQueryMarks(queryMarks.queryShapeIndex(catalogue.queryShapeMarks, catalogue.bindingKeyMarks).since, index.queryShapes);
    return index;
}

/** Copy `owner → name → since` into one group of the index, above the base only. */
function readQueryMarks(marks: Record<string, SinceMap>, into: Record<string, SinceMap>): void {
    for (const [owner, names] of Object.entries(marks)) {
        const kept = valuesAbove(names);
        if (kept) into[owner] = kept;
    }
}

/** The predicates of the catalogue's query shapes, as the walk takes them beside the index. */
export function buildShapeTests(catalogue: Catalogue): ShapeTests {
    return queryMarks.queryShapeIndex(catalogue.queryShapeMarks, catalogue.bindingKeyMarks).tests;
}

/** The whole live catalogue, as buildSinceIndex reads it. Also what a test passes to _withCatalogue after changing a table in place. */
export function liveCatalogue(): Catalogue {
    return {
        componentSpecs: specs.COMPONENT_SPECS,
        styleKnobs: specs.STYLE_KNOBS,
        stepSpecs: specs.STEP_SPECS,
        actionSpecs: specs.ACTION_SPECS,
        bindingKindSince: specs.BINDING_KIND_SINCE,
        definitionKeys: definitionKeys(),
        keyTables: {
            screen: specs.SCREEN_SPEC,
            theme: specs.THEME_SPEC,
            design: specs.DESIGN_SPEC,
            section: specs.KEY_MARKS.section,
            sectionStyle: specs.KEY_MARKS.sectionStyle,
            node: specs.KEY_MARKS.node,
            nav: specs.KEY_MARKS.nav,
            navGroup: specs.KEY_MARKS.navGroup,
            variable: specs.KEY_MARKS.variable,
            codePin: specs.KEY_MARKS.codePin,
            codeComponent: specs.KEY_MARKS.codeComponent,
            codeCapability: specs.KEY_MARKS.codeCapability,
        },
        queryValuesSince: QUERY_VALUES_SINCE,
        bindingKeyMarks: specs.KEY_MARKS.binding,
        queryShapeMarks: specs.KEY_MARKS.queryShape,
    };
}

// Built once: the catalogue and the key registry are fixed after load.
const live: { index: SinceIndex; tests: ShapeTests } = { index: buildSinceIndex(liveCatalogue()), tests: buildShapeTests(liveCatalogue()) };
let override: typeof live | null = null;

/** The lowest schema version `definition` can be stored as (2 unless it uses something marked since 3 or higher). */
export function requiredSchemaVersion(definition: unknown): number {
    const { index, tests } = override || live;
    // A mapping kind added after the base (schemaSinceMappings.mts) is a value form too, like an asset reference.
    let required = Math.max(requiredWithIndex(definition, index, tests), mappingKindSince(definition));
    if (required < ACTION_LIST_SINCE && hasActionListSlot(definition, specs.EVENT_NAMES)) required = ACTION_LIST_SINCE;
    // A colour knob holding token:<name> of design.tokens (designTokens.mts) is read by schema 3 only.
    if (required < TOKEN_REF_SINCE && hasStyleTokenRef(definition)) required = TOKEN_REF_SINCE;
    // A stable step id (`sid`, stepIds.mts) on a sequence step is read by schema 4 only.
    if (required < STEP_ID_SINCE && hasStepIds(definition)) required = STEP_ID_SINCE;
    // A trigger is read only by a schema that knows its kind (each kind's `since`, triggers/kinds/*.mts).
    required = Math.max(required, triggerKindSince(definition));
    return required >= ASSET_REF_SINCE || !hasAssetRef(definition) ? required : ASSET_REF_SINCE;
}

/** The highest `since` of the kinds of the definition's triggers (0 without triggers, or with a kind this install does not know). */
function triggerKindSince(definition: unknown): number {
    const triggers = definition && typeof definition === 'object' ? (definition as { triggers?: unknown }).triggers : null;
    let since = 0;
    for (const t of Array.isArray(triggers) ? triggers : []) {
        const kind = t && typeof t === 'object' ? triggerKind((t as { kind?: unknown }).kind) : null;
        if (kind && kind.since > since) since = kind.since;
    }
    return since;
}

/** True when `definition` was written by an install that knows a newer schema than this one. */
export function isSchemaNewer(definition: unknown): boolean {
    return isNewerSchemaVersion(definition, specs.SCHEMA_VERSION_CURRENT);
}

export function schemaNewerMessage(definition: unknown): string {
    const got = (definition as { schemaVersion?: unknown } | null)?.schemaVersion;
    return `This app was made with a newer version of Bee Flow (definition version ${JSON.stringify(got)}; this installation reads up to ${specs.SCHEMA_VERSION_CURRENT}). Update Bee Flow to change it.`;
}

/** The 422 a save, publish or import answers for a definition this install must not rewrite. */
export function schemaNewerError(definition: unknown): Error {
    return new HttpError(422, SCHEMA_NEWER, schemaNewerMessage(definition));
}

/** The body of that 422, for a route that answers by hand. */
export function schemaNewerBody(definition: unknown): { error: string; code: string } {
    return { error: schemaNewerMessage(definition), code: SCHEMA_NEWER };
}

/**
 * The version an export envelope is written with, from what the definitions in
 * it need (shared/appDefinition/schemaVersion.mjs says how the number moves).
 */
export function envelopeVersionFor(baseVersion: number, definitions: unknown[]): number {
    let required = SCHEMA_VERSION_BASE;
    for (const def of definitions) required = Math.max(required, requiredSchemaVersion(def));
    return envelopeVersionForRequired(baseVersion, required);
}

export { supportedEnvelopeVersions };

/** Test-only: run `fn` against `catalogue` instead of the live one. */
export function _withCatalogue<T>(catalogue: Catalogue, fn: () => T): T {
    const before = override;
    override = { index: buildSinceIndex(catalogue), tests: buildShapeTests(catalogue) };
    try {
        return fn();
    } finally {
        override = before;
    }
}
