/**
 * The access contract of an app: what each role, and an anonymous visitor (`public`), can reach
 * in one version of it. Generated from the definition and the data model, never written by hand,
 * and compared in two directions when the app goes live (gate.mts):
 *
 *   - weaker (a role reaches more): asks for an acknowledgement, under every policy;
 *   - lost (a role no longer reaches a screen or an action it had): its own acknowledgement;
 *   - stronger (a role reaches less): shown, never asked.
 *
 * Per role: the screens it opens (runGateRules.roleAllows), the actions it can run, through
 * calls too (runGateRules.actionRoleAccess), and per table and verb a class none < own <
 * rowFilter < all (accessFilter.resolveScope plus the table's row rule for the role), with the
 * columns it may not read or not write (columnRights.mts). Besides the roles: roleMapping, the
 * public surface (publicAccess.resolvePublicSurface), the triggers the version arms (the pure
 * rules of triggers/triggerSync.mts) and, per action someone other than the owner can start,
 * what it reaches: the tables it writes, mail, automations and connectors on the owner's
 * credentials.
 *
 * Other parts add their own inputs through registerContractInput (code events, model tables,
 * hidden measures per role, measure thresholds; ./reachInputs.mts: connections, mail hooks, row
 * rules, documents, linked tables, what actions reach, part visibility, the app's switches): each builds a value for the contract and
 * compares two of them into lines of the same shape.
 */

import { ruleContract } from './businessRules.mts';
import { createRequire } from 'node:module';
import { actionsOf, isObject, listOf, roleKeysOf, tableKeyOf, indexTables, walkSteps } from './defWalk.mts';
import type { Obj } from './defWalk.mts';
import { EVERYONE_ROLE, PUBLIC_ROLE, actionValue, isEveryoneRole, mappedRoleValue, measureValue, mergeBooks, nameBook, roleValue, screenValue, tableValue, triggerValue } from './names.mts';
import type { NameBook } from './names.mts';
import { englishOf, msg } from './say.mts';
import type { Msg, MsgValue } from './say.mts';

const nodeRequire = createRequire(import.meta.url);

export type TableClass = 'none' | 'own' | 'rowFilter' | 'all';
export const CLASS_ORDER: readonly TableClass[] = Object.freeze(['none', 'own', 'rowFilter', 'all']);
export const VERBS = Object.freeze(['read', 'create', 'update', 'delete'] as const);
export type Verb = typeof VERBS[number];

export type TableRights = { read: TableClass; create: TableClass; update: TableClass; delete: TableClass; hidden: string[]; readOnly: string[] };
export type RoleContract = { screens: string[]; actions: string[]; tables: Record<string, TableRights> };
export type ActionEffects = { tables: string[]; mail: boolean; automations: string[]; connectors: string[] };
export type AccessContract = {
    version: 1;
    roles: Record<string, RoleContract>;
    roleMapping: { default: string | null; byGroup: Record<string, string> };
    publicSurface: { screens: string[]; actions: string[] } | null;
    /** `config`: what the trigger watches (its table, event, filter or schedule), as stable JSON; absent in older contracts. */
    armedTriggers: Array<{ id: string; kind: string; actionId: string; config?: string }>;
    effects: Record<string, ActionEffects>;
    extra: Record<string, unknown>;
    /** The names a person gave the parts of this version (./names.mts); absent in a contract stored before them. */
    names?: NameBook;
};

export type Direction = 'weaker' | 'lost' | 'stronger';
export type ContractLine = {
    key: string; code: string; direction: Direction; role: string | null; subject: string;
    from?: string; to?: string; text: string;
    /** The sentence as a key with values (namespace studio_golive), for the person's language. */
    msg?: Msg;
};

export type ContractInput = {
    name: string;
    build: (def: unknown, model: unknown) => unknown;
    compare: (before: unknown, after: unknown, names?: NameBook) => ContractLine[];
};

const INPUTS = new Map<string, ContractInput>([[ruleContract.name, ruleContract]]);

/** Another part adds its own input to the contract (a later registration of the same name replaces it). */
export function registerContractInput(input: ContractInput): void {
    INPUTS.set(input.name, input);
}

type Gate = {
    roleAllows: (o: unknown, role: string) => boolean;
    actionRoleAccess: (def: unknown, id: string, role: string) => { allowed: boolean };
};
type Access = {
    resolveScope: (t: unknown, role: string, verb: string) => unknown;
    rowFilterForAction: (entry: unknown, verb: string) => unknown;
    columnRightsFor: (t: unknown, role: string) => { hidden: readonly string[]; readOnly: readonly string[] } | null;
};

function gate(): Gate {
    return nodeRequire('../runGateRules.js') as Gate;
}

function access(): Access {
    const filter = nodeRequire('../../core/dataEngine/accessFilter.js') as { resolveScope: Access['resolveScope']; rowFilterForAction: Access['rowFilterForAction'] };
    const columns = nodeRequire('../../core/dataEngine/columnRights.mts') as { columnRightsFor: Access['columnRightsFor'] };
    return { resolveScope: filter.resolveScope, rowFilterForAction: filter.rowFilterForAction, columnRightsFor: columns.columnRightsFor };
}

/** The class of one (table, role, verb): the scope, narrowed to rowFilter when a rule for the role covers the verb. */
function classOf(a: Access, table: Obj, role: string, verb: Verb): TableClass {
    const scope = a.resolveScope(table, role, verb);
    if (verb === 'create') return scope === true ? 'all' : 'none';
    if (scope !== 'all') return scope === 'own' ? 'own' : 'none';
    const rules = isObject(table.access) && isObject(table.access.rowFilters) ? table.access.rowFilters : {};
    if (!Object.hasOwn(rules, role)) return 'all';
    let rule: unknown;
    try { rule = a.rowFilterForAction(rules[role], verb); } catch { return 'rowFilter'; }
    return rule === true || rule === null || rule === undefined ? 'all' : 'rowFilter';
}

function tableRights(a: Access, table: Obj, role: string): TableRights {
    const cols = a.columnRightsFor(table, role);
    return {
        read: classOf(a, table, role, 'read'), create: classOf(a, table, role, 'create'),
        update: classOf(a, table, role, 'update'), delete: classOf(a, table, role, 'delete'),
        hidden: cols ? [...cols.hidden].sort() : [], readOnly: cols ? [...cols.readOnly].sort() : [],
    };
}

function screensOf(def: unknown): Obj[] {
    return (isObject(def) ? listOf(def.screens) : []).filter(isObject);
}

function roleContract(def: unknown, model: unknown, role: string): RoleContract {
    const g = gate();
    const a = access();
    const tables: Record<string, TableRights> = {};
    for (const t of indexTables(model).tables) tables[tableKeyOf(t)] = tableRights(a, t, role);
    return {
        screens: screensOf(def).filter((s) => g.roleAllows(s, role)).map((s) => String(s.id)).sort(),
        actions: actionsOf(def).filter(([id]) => g.actionRoleAccess(def, id, role).allowed).map(([id]) => id).sort(),
        tables,
    };
}

function publicContract(def: unknown, model: unknown): { role: RoleContract; surface: { screens: string[]; actions: string[] } } | null {
    const { resolvePublicSurface } = nodeRequire('../publicAccess.js') as { resolvePublicSurface: (d: unknown) => { ok: boolean; screenIds?: Set<string>; actionIds?: Set<string> } };
    const surface = resolvePublicSurface(def);
    if (!surface.ok) return null;
    const a = access();
    const tables: Record<string, TableRights> = {};
    for (const t of indexTables(model).tables) tables[tableKeyOf(t)] = tableRights(a, t, 'public');
    const screens = [...(surface.screenIds ?? [])].sort();
    const actions = [...(surface.actionIds ?? [])].sort();
    return { role: { screens, actions, tables }, surface: { screens, actions } };
}

/** A value with its object keys in one order, so the same config gives the same text. */
function sortedKeys(v: unknown): unknown {
    if (Array.isArray(v)) return v.map(sortedKeys);
    if (!isObject(v)) return v ?? null;
    return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortedKeys(v[k])]));
}

function armedTriggers(def: unknown): AccessContract['armedTriggers'] {
    try {
        const { armedTriggersOf } = nodeRequire('../triggers/triggerSync.mts') as typeof import('../triggers/triggerSync.mts');
        const { triggerLimits } = nodeRequire('../triggers/triggerLimits.mts') as typeof import('../triggers/triggerLimits.mts');
        return armedTriggersOf(def, Date.now(), triggerLimits())
            .map((t) => ({ id: t.triggerId, kind: t.kind, actionId: t.actionId, config: JSON.stringify(sortedKeys(t.config)) }))
            .sort((x, y) => x.id.localeCompare(y.id));
    } catch {
        return [];
    }
}

type StepMetaOf = (kind: unknown) => { writesRecords?: boolean } | null;

/** What one action reaches, its callees included. */
function effectsOf(def: unknown, actionId: string, metaOf: StepMetaOf): ActionEffects {
    const { closeOverCalls } = nodeRequire('../actionCalls.mts') as typeof import('../actionCalls.mts');
    const actions = isObject(def) && isObject(def.actions) ? def.actions : {};
    const tables = new Set<string>();
    const automations = new Set<string>();
    const connectors = new Set<string>();
    let mail = false;
    for (const id of closeOverCalls(actions, [actionId])) {
        walkSteps(actions[id], (step) => {
            const meta = metaOf(step.kind);
            if (meta?.writesRecords && typeof step.tableId === 'string') tables.add(step.tableId);
            if (step.kind === 'send_email') mail = true;
            if (step.kind === 'run_automation' && typeof step.automationId === 'string') automations.add(step.automationId);
            if (typeof step.connectorId === 'string' && step.connectorId) connectors.add(step.connectorId);
        });
    }
    return { tables: [...tables].sort(), mail, automations: [...automations].sort(), connectors: [...connectors].sort() };
}

function roleMappingOf(model: unknown): AccessContract['roleMapping'] {
    const m = isObject(model) && isObject(model.roleMapping) ? model.roleMapping : {};
    const byGroup: Record<string, string> = {};
    for (const [g, r] of Object.entries(isObject(m.byGroup) ? m.byGroup : {})) if (typeof r === 'string') byGroup[g] = r;
    return { default: typeof m.default === 'string' && m.default ? m.default : null, byGroup };
}

/** The contract of one version: the definition with the data model it runs on. */
export function buildAccessContract(def: unknown, model: unknown): AccessContract {
    const roles: Record<string, RoleContract> = {};
    for (const role of roleKeysOf(def, model)) roles[role] = roleContract(def, model, role);
    const pub = publicContract(def, model);
    if (pub) roles.public = pub.role;
    const armed = armedTriggers(def);
    const reachable = new Set<string>();
    for (const r of Object.values(roles)) for (const id of r.actions) reachable.add(id);
    for (const t of armed) reachable.add(t.actionId);
    const { stepMetaOf } = nodeRequire('../componentSpecs/stepRegistry.js') as { stepMetaOf: StepMetaOf };
    const effects: Record<string, ActionEffects> = {};
    for (const id of [...reachable].sort()) effects[id] = effectsOf(def, id, stepMetaOf);
    const extra: Record<string, unknown> = {};
    for (const input of INPUTS.values()) extra[input.name] = input.build(def, model);
    return { version: 1, roles, roleMapping: roleMappingOf(model), publicSurface: pub ? pub.surface : null, armedTriggers: armed, effects, extra, names: nameBook(def, model) };
}

/** An empty contract: the version before an app's first publication, when only its owner reaches it. */
export function emptyContract(): AccessContract {
    return { version: 1, roles: {}, roleMapping: { default: null, byGroup: {} }, publicSurface: null, armedTriggers: [], effects: {}, extra: {} };
}

// ── Comparing two versions ───────────────────────────────────────────────────

const rank = (c: TableClass): number => CLASS_ORDER.indexOf(c);

function line(code: string, direction: Direction, role: string | null, subject: string, words: Msg): ContractLine {
    return { key: `${code}:${role ?? '-'}:${subject}`, code, direction, role, subject, text: englishOf(words), msg: words };
}

const EMPTY_ROLE: RoleContract = { screens: [], actions: [], tables: {} };
const NO_TABLE: TableRights = { read: 'none', create: 'none', update: 'none', delete: 'none', hidden: [], readOnly: [] };
const verbWord = (v: Verb): Msg => msg(`studio_golive.verb_${v}`);
const classWord = (c: TableClass): Msg => msg(`studio_golive.class_${c}`);

function compareLists(role: string, before: string[], after: string[], what: 'screen' | 'action', book: NameBook): ContractLine[] {
    const out: ContractLine[] = [];
    const was = new Set(before);
    const now = new Set(after);
    const who = roleValue(role, book);
    const value = (id: string): Msg => (what === 'screen' ? screenValue(id, book) : actionValue(id, book));
    for (const id of after) if (!was.has(id)) out.push(line(`${what}_reached`, 'weaker', role, id, msg(`studio_golive.${what}_reached`, { role: who, [what]: value(id) })));
    for (const id of before) if (!now.has(id)) out.push(line(`${what}_lost`, 'lost', role, id, msg(`studio_golive.${what}_lost`, { role: who, [what]: value(id) })));
    return out;
}

function compareTable(role: string, table: string, b: TableRights, a: TableRights, book: NameBook): ContractLine[] {
    const out: ContractLine[] = [];
    const who = roleValue(role, book);
    const tableName = tableValue(table, book);
    const field = (col: string): string => book.fields[`${table}.${col}`] ?? col;
    for (const verb of VERBS) {
        const from = b[verb];
        const to = a[verb];
        const values = { role: who, table: tableName, verb: verbWord(verb), rows: classWord(to), was: classWord(from) };
        const create = verb === 'create' ? '_create' : '';
        if (rank(to) > rank(from)) out.push({ ...line('table_wider', 'weaker', role, `${table}.${verb}`, msg(`studio_golive.table_wider${create}`, values)), from, to });
        else if (rank(to) < rank(from)) out.push({ ...line('table_narrower', 'stronger', role, `${table}.${verb}`, msg(`studio_golive.table_narrower${create}`, values)), from, to });
    }
    for (const col of b.hidden) if (!a.hidden.includes(col)) out.push(line('column_visible', 'weaker', role, `${table}.${col}`, msg('studio_golive.column_visible', { role: who, table: tableName, field: field(col) })));
    for (const col of a.hidden) if (!b.hidden.includes(col)) out.push(line('column_hidden', 'stronger', role, `${table}.${col}`, msg('studio_golive.column_hidden', { role: who, table: tableName, field: field(col) })));
    for (const col of b.readOnly) if (!a.readOnly.includes(col)) out.push(line('column_writable', 'weaker', role, `${table}.${col}`, msg('studio_golive.column_writable', { role: who, table: tableName, field: field(col) })));
    return out;
}

function compareRole(role: string, b: RoleContract, a: RoleContract, book: NameBook): ContractLine[] {
    const out = [...compareLists(role, b.screens, a.screens, 'screen', book), ...compareLists(role, b.actions, a.actions, 'action', book)];
    for (const table of new Set([...Object.keys(b.tables), ...Object.keys(a.tables)])) {
        out.push(...compareTable(role, table, b.tables[table] ?? NO_TABLE, a.tables[table] ?? NO_TABLE, book));
    }
    return out;
}

function compareRoleMapping(b: AccessContract['roleMapping'], a: AccessContract['roleMapping'], book: NameBook): ContractLine[] {
    const out: ContractLine[] = [];
    if (b.default !== a.default) {
        out.push({ ...line('role_mapping_changed', 'weaker', null, 'default', msg('studio_golive.role_mapping_default', { to: mappedRoleValue(a.default, book), from: mappedRoleValue(b.default, book) })), from: b.default ?? '', to: a.default ?? '' });
    }
    for (const g of new Set([...Object.keys(b.byGroup), ...Object.keys(a.byGroup)])) {
        if (b.byGroup[g] === a.byGroup[g]) continue;
        out.push({ ...line('role_mapping_changed', 'weaker', null, `group:${g}`, msg('studio_golive.role_mapping_group', { to: mappedRoleValue(a.byGroup[g] ?? null, book), from: mappedRoleValue(b.byGroup[g] ?? null, book) })), from: b.byGroup[g] ?? '', to: a.byGroup[g] ?? '' });
    }
    return out;
}

const NO_EFFECTS: ActionEffects = { tables: [], mail: false, automations: [], connectors: [] };

/** The new reach of one action: mail, tables, automations, connectors it did not have. */
function effectLines(id: string, eff: ActionEffects, was: ActionEffects, isPublic: boolean, book: NameBook): ContractLine[] {
    const role = isPublic ? PUBLIC_ROLE : null;
    const base = { action: actionValue(id, book), who: isPublic ? msg('studio_golive.effect_by_public') : '' };
    const add = (subject: string, kind: string, extra: Record<string, MsgValue> = {}): ContractLine => line('effect_added', 'weaker', role, `${id}:${subject}`, msg(`studio_golive.effect_${kind}`, { ...base, ...extra }));
    return [
        ...(eff.mail && !was.mail ? [add('mail', 'mail')] : []),
        ...eff.tables.filter((t) => !was.tables.includes(t)).map((t) => add(`table:${t}`, 'table', { table: tableValue(t, book) })),
        ...eff.automations.filter((x) => !was.automations.includes(x)).map((x) => add(`automation:${x}`, 'automation')),
        ...eff.connectors.filter((c) => !was.connectors.includes(c)).map((c) => add(`connector:${c}`, 'connector')),
    ];
}

function compareEffects(b: AccessContract, a: AccessContract, book: NameBook): ContractLine[] {
    const publicActions = new Set(a.roles.public?.actions ?? []);
    return Object.entries(a.effects).flatMap(([id, eff]) => effectLines(id, eff, b.effects[id] ?? NO_EFFECTS, publicActions.has(id), book));
}

function compareTriggers(b: AccessContract, a: AccessContract, book: NameBook): ContractLine[] {
    const was = new Map(b.armedTriggers.map((t) => [t.id, t]));
    const now = new Set(a.armedTriggers.map((t) => t.id));
    // Armed in both, but of another kind or starting another action: a change of what runs by itself.
    const changed = a.armedTriggers.filter((t) => {
        const old = was.get(t.id);
        // Another kind, another action, or (where both versions say it) another table, event, filter or schedule.
        return !!old && (old.kind !== t.kind || old.actionId !== t.actionId || (old.config !== undefined && t.config !== undefined && old.config !== t.config));
    });
    return [
        ...a.armedTriggers.filter((t) => !was.has(t.id)).map((t) => line('trigger_armed', 'weaker', null, t.id, msg('studio_golive.trigger_armed', { trigger: triggerValue(t.id, book), action: actionValue(t.actionId, book) }))),
        ...changed.map((t) => line('trigger_changed', 'weaker', null, t.id, msg('studio_golive.trigger_changed', { trigger: triggerValue(t.id, book), action: actionValue(t.actionId, book) }))),
        ...b.armedTriggers.filter((t) => !now.has(t.id)).map((t) => line('trigger_disarmed', 'stronger', null, t.id, msg('studio_golive.trigger_disarmed', { trigger: triggerValue(t.id, book) }))),
    ];
}

/**
 * Whether nobody can hold the role `app` in a version: it is no declared role, not the default and
 * no group maps to it (members get a declared role or `member`). A table's rules still name it,
 * so it has a contract, but its lines change nothing for anyone and are left out. Every other
 * role keeps its lines: members hold `member` and roles a model no longer declares. An older
 * stored contract, without its names, keeps every line.
 */
function everyoneUnheld(c: AccessContract): boolean {
    if (!c.names) return false;
    if (c.names.declared.includes(EVERYONE_ROLE) || c.roleMapping.default === EVERYONE_ROLE) return false;
    return !Object.values(c.roleMapping.byGroup).includes(EVERYONE_ROLE);
}

/** Every difference between two contracts, as lines: weaker and lost ask for an acknowledgement, stronger is shown. */
export function compareContracts(before: AccessContract, after: AccessContract): ContractLine[] {
    const book = mergeBooks(before.names, after.names);
    const skipEveryone = everyoneUnheld(after) && (!before.names || everyoneUnheld(before));
    const out: ContractLine[] = [];
    for (const role of new Set([...Object.keys(before.roles), ...Object.keys(after.roles)])) {
        out.push(...compareRole(role, before.roles[role] ?? EMPTY_ROLE, after.roles[role] ?? EMPTY_ROLE, book));
    }
    out.push(...compareRoleMapping(before.roleMapping, after.roleMapping, book), ...compareEffects(before, after, book), ...compareTriggers(before, after, book));
    for (const input of INPUTS.values()) out.push(...input.compare(before.extra[input.name], after.extra[input.name], book));
    const seen = new Set<string>();
    return out.filter((l) => !(skipEveryone && l.role === EVERYONE_ROLE) && (seen.has(l.key) ? false : (seen.add(l.key), true)));
}

/** The lines that ask for an acknowledgement. */
export const needsAck = (l: ContractLine): boolean => l.direction !== 'stronger';

// ── Measures: the hidden measures per role (measureAccess.mts) ───────────────

type MeasureAccess = typeof import('../../core/dataEngine/measures/measureAccess.mts');
const measureAccess = (): MeasureAccess => nodeRequire('../../core/dataEngine/measures/measureAccess.mts') as MeasureAccess;

// A measure that becomes visible to a role is a widening: it waits for an acknowledgement.
registerContractInput({
    name: 'measures',
    build: (_def, model) => measureAccess().measureVisibility(model),
    compare: (before, after, names) => {
        const book = names ?? mergeBooks(null, null);
        return Object.entries(measureAccess().widenedBetween(before as never, after as never)).flatMap(([role, keys]) =>
            keys.map((ref) => line('measure_visible', 'weaker', role, `measure:${ref}`, msg('studio_golive.measure_visible', { role: roleValue(role, book), measure: measureValue(ref, book) }))));
    },
});

/** What goes live at a first publication, for its one summary line (gate.mts): per role what it reaches. */
export function firstPublicationValues(after: AccessContract): { who: Msg[]; screens: number; actions: number; tables: number } {
    const book = mergeBooks(null, after.names);
    const skipEveryone = everyoneUnheld(after);
    const roles = Object.keys(after.roles).filter((r) => !(skipEveryone && r === EVERYONE_ROLE));
    const reach = (pick: (r: RoleContract) => string[]): number => new Set(roles.flatMap((r) => pick(after.roles[r]))).size;
    const tables = new Set(roles.flatMap((r) => Object.entries(after.roles[r].tables).filter(([, t]) => t.read !== 'none' || t.create !== 'none').map(([key]) => key)));
    // Everyone who can open the app first, anonymous visitors last, the named roles between.
    const order = (r: string): number => (isEveryoneRole(r, book) ? 0 : r === PUBLIC_ROLE ? 2 : 1);
    const who = roles.sort((x, y) => order(x) - order(y) || x.localeCompare(y)).map((r) => roleValue(r, book));
    return { who, screens: reach((r) => r.screens), actions: reach((r) => r.actions), tables: tables.size };
}
