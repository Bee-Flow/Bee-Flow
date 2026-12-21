/**
 * What changes when a candidate goes live, against the published version: the one list "What
 * changes" of the publish dialog, and which tests that touches.
 *
 * Compared per id: screens, actions, variables, triggers, the public page, the other top-level
 * keys of the definition, and the data model of the last publication (tables and fields by key,
 * a field's type apart). Other parts add a section of their own (registerImpactSection: files and
 * schemas of code, the data model with who changed it, sources, recipes, measures).
 *
 * Who it touches (the selection of the fast round):
 *   - a changed action, and every action that calls it (reverse over actionCalls);
 *   - a changed screen, and every screen that wires a touched action (nodeActionRefs);
 *   - a changed or removed field: every screen, action and formula that uses it (fieldRefs.mts),
 *     on screens that did not change too; a type change pulls in every one of them each round;
 *   - a test whose target is a touched action, or whose touch set (the tables its last green run
 *     wrote) holds a changed table.
 * The full round at publish runs every test regardless (gate.mts); this is the fast round's set.
 *
 * Every line carries a key with values (say.mts) naming each part by the name a person gave it
 * (names.mts). Parts are compared in canonical form (sorted keys): the live definition comes back
 * from the database with its keys in another order, which is no change.
 */

import { changedDataTargets, dataCoverageRows } from './scanWarning.mts';
import type { DataCoverageRow } from './scanWarning.mts';
import { createRequire } from 'node:module';
import { actionsOf, fieldsOf, indexTables, isObject, listOf, tableKeyOf, textOf, walkNodes } from './defWalk.mts';
import type { ModelTable, Obj } from './defWalk.mts';
import { fieldRefsOf, refsByField, screensOfRefs } from './fieldRefs.mts';
import type { FieldRef } from './fieldRefs.mts';
import { actionValue, fieldValue, mergeBooks, nameBook, placeName, screenValue, tableValue, triggerValue, typeValue } from './names.mts';
import type { NameBook } from './names.mts';
import { msg, say } from './say.mts';
import type { Msg, MsgValue } from './say.mts';

const nodeRequire = createRequire(import.meta.url);

export type ChangeKind = 'added' | 'removed' | 'changed' | 'typeChanged';
export type Change = { area: string; id: string; change: ChangeKind; text: string; from?: string; to?: string; msg?: Msg };
export type TypeChange = {
    table: string; field: string; from: string; to: string; screens: string[];
    formulas: Array<{ expr: string; screenId: string | null; nodeId: string | null; actionId: string | null }>;
    /** Which screens read the field, by their names (none when no screen reads it). */
    text?: string; msg?: Msg;
};
export type ImpactTest = { id: string; name: string; kind: string; target: Obj; revision?: number; touch?: Obj | null };
export type Impact = {
    changes: Change[];
    sections: Record<string, Change[]>;
    typeChanges: TypeChange[];
    affected: { actions: string[]; screens: string[]; tests: Array<{ id: string; name: string; reason: string }> };
    /** Per recipe and measure: changed by this publication, and whether a test is about it. */
    dataCoverage: DataCoverageRow[];
};

export type ImpactInput = {
    publishedDef: unknown; publishedModel: unknown; def: unknown; model: unknown; tests?: ImpactTest[];
    /** Nothing of the app was live before (the caller may pass an empty published definition then). */
    first?: boolean;
    /** The files of the pinned code trees, for the files section of code (code/goLiveInputs.mts). */
    codeTrees?: { before: Array<{ path: string; sha256: string }> | null; after: Array<{ path: string; sha256: string }> | null };
};

type Section = (input: ImpactInput) => Change[];
const SECTIONS = new Map<string, Section>();

/** Another part adds its own section to "What changes". */
export function registerImpactSection(name: string, section: Section): void {
    SECTIONS.set(name, section);
}

const { canonicalJson } = nodeRequire('../../utils/stableJson') as { canonicalJson: (v: unknown) => string };
/** The same part, whatever order its keys come in (the database reorders the keys of the live version). */
const same = (a: unknown, b: unknown): boolean => canonicalJson(a ?? null) === canonicalJson(b ?? null);

/** One line of "What changes": "New: …", "Changed: …" or "Removed: …" with the part's name. */
function changeLine(area: string, id: string, change: Exclude<ChangeKind, 'typeChanged'>, thing: MsgValue): Change {
    const words = say(`studio_golive.change_${change}`, { thing });
    return { area, id, change, text: words.text, msg: words.msg };
}

function byId(list: unknown, idKey = 'id'): Map<string, unknown> {
    const out = new Map<string, unknown>();
    for (const x of listOf(list)) if (isObject(x) && textOf(x[idKey])) out.set(textOf(x[idKey]), x);
    return out;
}

function compareMaps(area: string, before: Map<string, unknown>, after: Map<string, unknown>, thing: (id: string) => MsgValue): Change[] {
    const out: Change[] = [];
    for (const [id, v] of after) {
        if (!before.has(id)) out.push(changeLine(area, id, 'added', thing(id)));
        else if (!same(before.get(id), v)) out.push(changeLine(area, id, 'changed', thing(id)));
    }
    for (const id of before.keys()) if (!after.has(id)) out.push(changeLine(area, id, 'removed', thing(id)));
    return out;
}

/** Parts of the definition with a section of their own, here or in a registered section. */
const OWN_KEYS = new Set(['screens', 'actions', 'variables', 'triggers', 'publicAccess', 'code', 'codeComponents', 'schemaVersion']);
/** The other top-level parts of a definition, by the words a person knows them by; the rest is "other settings". */
const PART_WORDS: Readonly<Record<string, string>> = Object.freeze({
    meta: 'part_meta', theme: 'part_theme', design: 'part_design', nav: 'part_nav', roles: 'part_roles',
    homeScreenId: 'part_home', aiBrowsing: 'part_ai_browsing',
});

/** `first`: nothing was live before, so every part goes live for the first time: "New", never "Changed". */
function partLines(b: Obj, a: Obj, first: boolean): Change[] {
    const out: Change[] = [];
    const other: string[] = [];
    const kind = first ? 'added' : 'changed';
    for (const key of new Set([...Object.keys(b), ...Object.keys(a)])) {
        if (OWN_KEYS.has(key) || same(b[key], a[key])) continue;
        if (Object.hasOwn(PART_WORDS, key)) out.push(changeLine('definition', key, kind, msg(`studio_golive.${PART_WORDS[key]}`)));
        else other.push(key);
    }
    // Settings without a word of their own are one line, never their internal names.
    if (other.length) out.push(changeLine('definition', other.sort().join(','), kind, msg('studio_golive.part_other')));
    return out;
}

function definitionChanges(before: unknown, after: unknown, book: NameBook, first: boolean): Change[] {
    const b = isObject(before) ? before : {};
    const a = isObject(after) ? after : {};
    const actionMap = (d: Obj): Map<string, unknown> => new Map(actionsOf(d));
    const out = [
        ...compareMaps('screen', byId(b.screens), byId(a.screens), (id) => screenValue(id, book)),
        ...compareMaps('action', actionMap(b), actionMap(a), (id) => actionValue(id, book)),
        ...compareMaps('variable', byId(b.variables, 'name'), byId(a.variables, 'name'), (id) => msg('studio_golive.thing_variable', { name: id })),
        ...compareMaps('trigger', byId(b.triggers), byId(a.triggers), (id) => triggerValue(id, book)),
    ];
    if (!same(b.publicAccess, a.publicAccess)) {
        const change = !b.publicAccess ? 'added' : (!a.publicAccess ? 'removed' : 'changed');
        out.push(changeLine('publicAccess', 'public', change, msg('studio_golive.thing_public_page')));
    }
    return [...out, ...partLines(b, a, first)];
}

const fieldThing = (key: string, name: string, book: NameBook): Msg => msg('studio_golive.thing_field', { name: fieldValue(key, name, book) });

function fieldChange(key: string, name: string, old: Obj | undefined, now: Obj, book: NameBook): Change | null {
    const id = `${key}.${name}`;
    if (!old) return changeLine('field', id, 'added', fieldThing(key, name, book));
    if (old.type !== now.type) {
        const words = say('studio_golive.change_field_type', { field: fieldThing(key, name, book), from: typeValue(textOf(old.type)), to: typeValue(textOf(now.type)) });
        return { area: 'field', id, change: 'typeChanged', from: textOf(old.type), to: textOf(now.type), text: words.text, msg: words.msg };
    }
    return same(old, now) ? null : changeLine('field', id, 'changed', fieldThing(key, name, book));
}

function tableChanges(key: string, was: ModelTable, now: ModelTable, book: NameBook): Change[] {
    const wasFields = new Map(fieldsOf(was).map((f) => [textOf(f.key), f]));
    const nowFields = new Map(fieldsOf(now).map((f) => [textOf(f.key), f]));
    const out = [...nowFields].map(([name, f]) => fieldChange(key, name, wasFields.get(name), f, book)).filter((c): c is Change => c !== null);
    for (const name of wasFields.keys()) if (!nowFields.has(name)) out.push(changeLine('field', `${key}.${name}`, 'removed', fieldThing(key, name, book)));
    const { fields: _wf, ...wasRest } = was;
    const { fields: _nf, ...nowRest } = now;
    if (!same(wasRest, nowRest)) out.push(changeLine('table', key, 'changed', msg('studio_golive.thing_table_settings', { name: tableValue(key, book) })));
    return out;
}

const rolesById = (m: unknown): Map<string, unknown> => byId(isObject(m) ? m.roles : null, 'key');
const connectorsOf = (m: unknown): Map<string, unknown> => byId(isObject(m) ? m.connectors : null);

/** A connection by its name; one with a load block is a source that fills a table. */
function connectorThing(id: string, before: unknown, after: unknown): Msg {
    const c = (connectorsOf(after).get(id) ?? connectorsOf(before).get(id)) as Obj;
    const name = textOf(c.name) || textOf(c.label) || id;
    return isObject(c.load) ? msg('studio_golive.thing_source', { name }) : msg('studio_golive.thing_connector', { name });
}

function modelChanges(before: unknown, after: unknown, book: NameBook, first: boolean): Change[] {
    const out: Change[] = [];
    const bKeys = new Map(indexTables(before).tables.map((t) => [tableKeyOf(t), t]));
    const aKeys = new Map(indexTables(after).tables.map((t) => [tableKeyOf(t), t]));
    for (const [key, t] of aKeys) {
        const was = bKeys.get(key);
        if (was) out.push(...tableChanges(key, was, t, book));
        else out.push(changeLine('table', key, 'added', msg('studio_golive.thing_table', { name: tableValue(key, book) })));
    }
    for (const key of bKeys.keys()) if (!aKeys.has(key)) out.push(changeLine('table', key, 'removed', msg('studio_golive.thing_table', { name: tableValue(key, book) })));
    out.push(...compareMaps('role', rolesById(before), rolesById(after), (id) => msg('studio_golive.thing_role', { name: book.roles[id] ?? id })));
    if (!same(isObject(before) ? before.roleMapping : null, isObject(after) ? after.roleMapping : null)) out.push(changeLine('model', 'roleMapping', first ? 'added' : 'changed', msg('studio_golive.thing_role_mapping')));
    out.push(...compareMaps('connector', connectorsOf(before), connectorsOf(after), (id) => connectorThing(id, before, after)));
    return [...out, ...settingLines(before, after, first)];
}

/**
 * The calendar (time zone, fiscal year) and the member list of the organisation. The member list
 * switched on is wider access, said by the data model section (dataModelImpact.mts); switched off
 * or changed otherwise it is said here.
 */
function settingLines(before: unknown, after: unknown, first: boolean): Change[] {
    const b = isObject(before) ? before : {};
    const a = isObject(after) ? after : {};
    const out: Change[] = [];
    if (!same(b.calendar, a.calendar)) out.push(changeLine('model', 'calendar', b.calendar ? (a.calendar ? 'changed' : 'removed') : 'added', msg('studio_golive.thing_calendar')));
    const members = (m: Obj): boolean => isObject(m.directory) && m.directory.orgMembers === true;
    const switchedOn = !members(b) && members(a);
    if (!same(b.directory, a.directory) && !switchedOn) out.push(changeLine('model', 'directory', first ? 'added' : 'changed', msg('studio_golive.thing_member_list')));
    return out;
}

/** The words of a registered section's line that came without them (the code sections). */
function wordsOf(c: Change): Change {
    if (c.msg) return c;
    const thing = c.area === 'codeFile'
        ? (c.id === '*' ? msg('studio_golive.thing_code') : msg('studio_golive.thing_code_file', { path: c.id }))
        : (c.area === 'codeSchema' ? msg('studio_golive.thing_code_component', { name: c.id }) : null);
    if (!thing || c.change === 'typeChanged') return c;
    return { ...c, msg: msg(`studio_golive.change_${c.change}`, { thing }) };
}

/**
 * The tests section, against the tests of the last publication's report: a new test, a test with a
 * new revision, a test that is gone. Called by the gate, which has the report.
 */
export function testChanges(previous: Obj | null | undefined, tests: ImpactTest[]): Change[] {
    const was = new Map<string, Obj>();
    for (const t of listOf(previous?.tests)) if (isObject(t) && textOf(t.id)) was.set(textOf(t.id), t);
    const thing = (name: string): Msg => msg('studio_golive.thing_test', { name });
    const out: Change[] = [];
    for (const t of tests) {
        const old = was.get(t.id);
        if (!old) out.push(changeLine('test', t.id, 'added', thing(t.name)));
        else if (Number(old.revision ?? 0) !== Number(t.revision ?? 0)) out.push(changeLine('test', t.id, 'changed', thing(t.name)));
    }
    const now = new Set(tests.map((t) => t.id));
    for (const [id, t] of was) if (!now.has(id)) out.push(changeLine('test', id, 'removed', thing(textOf(t.name) || id)));
    return out;
}

/** The actions that call any of `ids`, through any number of calls, plus `ids`. */
function withCallers(def: unknown, ids: Set<string>): Set<string> {
    const { closeOverCalls } = nodeRequire('../actionCalls.mts') as typeof import('../actionCalls.mts');
    const actions = isObject(def) && isObject(def.actions) ? def.actions : {};
    const out = new Set(ids);
    for (const [id] of actionsOf(def)) {
        if ([...closeOverCalls(actions, [id])].some((x) => ids.has(x))) out.add(id);
    }
    return out;
}

function screensWiring(def: unknown, actions: Set<string>): Set<string> {
    const { nodeActionRefs } = nodeRequire('../nodeActionRefs.mts') as typeof import('../nodeActionRefs.mts');
    const out = new Set<string>();
    walkNodes(def, ({ screenId, node }) => { if (nodeActionRefs(node).some((r) => actions.has(r.actionId))) out.add(screenId); });
    return out;
}

/** "The field “Deals › Amount” is read on Pipeline, Deals": the screens by name; nothing when none reads it. */
function readOn(table: string, field: string, screens: string[], book: NameBook): Pick<TypeChange, 'text' | 'msg'> {
    if (!screens.length) return {};
    const names = screens.map((id) => placeName('screen', id, book) ?? msg('studio_golive.screen_unnamed'));
    return say('studio_golive.type_change_read', { field: fieldValue(table, field, book), screens: names });
}

function typeChangesOf(changes: Change[], refs: Map<string, FieldRef[]>, def: unknown, book: NameBook): TypeChange[] {
    return changes.filter((c) => c.change === 'typeChanged').map((c) => {
        const list = refs.get(c.id) ?? [];
        const [table, field] = c.id.split('.');
        const formulas = new Map<string, TypeChange['formulas'][number]>();
        for (const r of list) {
            if (r.via !== 'formula') continue;
            const f = { expr: r.expr ?? '', screenId: r.screenId, nodeId: r.nodeId, actionId: r.actionId };
            formulas.set(JSON.stringify(f), f);
        }
        const screens = screensOfRefs(def, list);
        return { table, field, from: c.from ?? '', to: c.to ?? '', screens, formulas: [...formulas.values()], ...readOn(table, field, screens, book) };
    });
}

function tableIdsOf(model: unknown, keys: Set<string>): Set<string> {
    const out = new Set<string>();
    for (const t of indexTables(model).tables) if (keys.has(tableKeyOf(t))) { out.add(tableKeyOf(t)); if (textOf(t.id)) out.add(textOf(t.id)); }
    return out;
}

function affectedTests(tests: ImpactTest[], actions: Set<string>, tables: Set<string>, screens: Set<string>): Impact['affected']['tests'] {
    const out: Impact['affected']['tests'] = [];
    for (const t of tests) {
        const actionId = textOf(t.target.actionId);
        const screenId = textOf(t.target.screenId);
        const writes = isObject(t.touch) ? listOf(t.touch.writes).map(String) : [];
        // A screen test also depends on the actions its clicks ran on its last green run.
        const clicked = isObject(t.touch) ? listOf(t.touch.actions).map(String) : [];
        if (actionId && actions.has(actionId)) out.push({ id: t.id, name: t.name, reason: `its action "${actionId}" is touched` });
        else if (screenId && screens.has(screenId)) out.push({ id: t.id, name: t.name, reason: `its screen "${screenId}" is touched` });
        else if (clicked.some((a) => actions.has(a))) out.push({ id: t.id, name: t.name, reason: 'it ran an action that is touched' });
        else if (writes.some((w) => tables.has(w))) out.push({ id: t.id, name: t.name, reason: 'it wrote a table that changed' });
    }
    return out;
}

/** These checks can change without an action or a screen being edited. Include deleted
 * targets too, so the runner can flag a saved test that no longer fits the app. */
function affectedBySettings(tests: ImpactTest[], changes: Change[]): Impact['affected']['tests'] {
    const changed = new Set(changes.map(c => `${c.area}:${c.id}`));
    const roles = changes.some(c => c.area === 'role' || c.area === 'table' || c.area === 'field' || c.id === 'roleMapping' || c.id === 'roles');
    const styling = changes.some(c => c.area === 'definition' && ['theme', 'design', 'nav'].includes(c.id));
    const removed = new Set(changes.filter(c => c.change === 'removed').map(c => `${c.area}:${c.id}`));
    const out: Impact['affected']['tests'] = [];
    for (const t of tests) {
        const { actionId, screenId, triggerId } = t.target;
        const add = (reason: string) => out.push({ id: t.id, name: t.name, reason });
        if (triggerId && changed.has(`trigger:${triggerId}`)) add('its record trigger changed');
        else if (t.kind === 'access' && roles) add('roles or table access changed');
        else if (t.kind === 'public' && changed.has('publicAccess:public')) add('the public page changed');
        else if (screenId && styling) add('the appearance of its screen changed');
        else if (removed.has(`screen:${screenId}`) || removed.has(`action:${actionId}`)) add('its target was removed');
    }
    return out;
}

/** The tests of a recipe, a measure or a source this publication changes: they run in the fast round. */
function affectedDataTests(tests: ImpactTest[], input: ImpactInput): Impact['affected']['tests'] {
    const changed = changedDataTargets(input.publishedModel, input.model);
    return tests.filter((t) => t.kind === 'recipe' || t.kind === 'measure' || t.kind === 'load').flatMap((t) => {
        const key = t.kind === 'load' ? textOf(t.target.source) : textOf(t.target[t.kind === 'recipe' ? 'table' : 'measure']);
        return changed[t.kind as 'recipe' | 'measure' | 'load'].has(key) ? [{ id: t.id, name: t.name, reason: `the ${t.kind === 'load' ? 'source' : t.kind} ${key} changes` }] : [];
    });
}

/** Each test once, with the first reason found (a recipe or load test can also have written a changed table). */
function onceEach(list: Impact['affected']['tests']): Impact['affected']['tests'] {
    const seen = new Set<string>();
    return list.filter((t) => (seen.has(t.id) ? false : (seen.add(t.id), true)));
}

/** "What changes" and who it touches. */
export function computeImpact(input: ImpactInput): Impact {
    const book = mergeBooks(nameBook(input.publishedDef, input.publishedModel), nameBook(input.def, input.model));
    const sections: Record<string, Change[]> = {};
    for (const [name, section] of SECTIONS) sections[name] = section(input).map(wordsOf);
    // A sentence a section says (a new role, who gets which role) is said there only, never twice.
    const inSections = new Set(Object.values(sections).flat().map((c) => c.text));
    const first = input.first ?? !isObject(input.publishedDef);
    const changes = [...definitionChanges(input.publishedDef, input.def, book, first), ...modelChanges(input.publishedModel, input.model, book, first)]
        .filter((c) => !inSections.has(c.text));

    const changedFields = new Set(changes.filter((c) => c.area === 'field' && c.change !== 'added').map((c) => c.id));
    const refs = refsByField([...fieldRefsOf(input.def, input.model), ...fieldRefsOf(input.publishedDef, input.publishedModel)]);
    const fieldRefs = [...changedFields].flatMap((k) => refs.get(k) ?? []);

    const actions = withCallers(input.def, new Set([
        ...changes.filter((c) => c.area === 'action' && c.change !== 'removed').map((c) => c.id),
        ...fieldRefs.map((r) => r.actionId).filter((x): x is string => !!x),
    ]));
    const screens = new Set([
        ...changes.filter((c) => c.area === 'screen' && c.change !== 'removed').map((c) => c.id),
        ...screensWiring(input.def, actions),
        ...screensOfRefs(input.def, fieldRefs),
    ]);
    const changedTables = tableIdsOf(input.publishedModel, new Set(changes.filter((c) => c.area === 'table' || c.area === 'field').map((c) => c.id.split('.')[0])));
    const tests = input.tests ?? [];
    return {
        changes, sections, typeChanges: typeChangesOf(changes, refs, input.def, book),
        affected: { actions: [...actions].sort(), screens: [...screens].sort(), tests: onceEach([
            ...affectedTests(tests, actions, changedTables, screens), ...affectedBySettings(tests, changes), ...affectedDataTests(tests, input),
        ]) },
        dataCoverage: dataCoverageRows(input.publishedModel, input.model, tests),
    };
}
