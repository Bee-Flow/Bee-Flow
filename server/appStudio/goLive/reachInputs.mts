/**
 * What else widens who reaches what in a version, as inputs of the access contract
 * (./accessContract.mts registerContractInput): each a value per version, compared into lines the
 * check before publication asks to acknowledge.
 *
 *   connectors      every connection of the data model: any person the app is published to may run
 *                   one on the owner's credentials (routes/studioAppConnectors.js), so a new or
 *                   changed one is a line
 *   mailboxHooks    a connection's action for every arriving mail (onNewRecord), run as the owner
 *   rowRules        each role's row rule on each table: a rule replaced by another is a line (a rule
 *                   added or removed changes the role's class, which the contract says already)
 *   documents       the owner's Studio documents each role reaches (appDocuments/pool.mts)
 *   linkedTables    a table linked to a Studio table, with its link mode
 *   actionReach     what each action reaches beyond the effects: mail recipients, approval
 *                   requests, documents it fills or copies, web search and browsing
 *   partVisibility  the sections and components each role sees, for the parts both versions have
 *                   (a code screen's one component and every placed code component among them)
 *   appSwitches     the app's own switches: the server scope, the link hosts, web search, browsing
 *   reportReads     what a report screen offers a role on a table: a filter that lists the values of a
 *                   field, a chart whose numbers can list the rows behind them
 *   modelReads      what a model table's recipe reads, for a table some role reads (../warehouse/modelContract.mts)
 *   codeReads       what each placed code component reads (the tables and measures of its queries and
 *                   binding values), per role that sees it: a code screen is one such component. Its
 *                   events, and what they send out, are code/goLiveInputs.mts (codeEvents)
 *
 *   codeLibraries   the release of each organisation library the app's code pins: a new pin, or a pin moved to
 *                   another release, changes the code that runs
 *
 * Both versions are built with these inputs when they are compared (gateInputs.mts builds the
 * published one again), so an app is asked only about what changed. A version stored without an
 * input (an older report) gives no line for it. Pure apart from the shared rules it reads.
 */

import { createRequire } from 'node:module';
import { registerContractInput } from './accessContract.mts';
import type { ContractLine, Direction } from './accessContract.mts';
import { actionsOf, indexTables, isObject, listOf, roleKeysOf, tableKeyOf, walkSteps } from './defWalk.mts';
import type { Obj } from './defWalk.mts';
import { actionValue, mergeBooks, roleValue, tableValue } from './names.mts';
import type { NameBook } from './names.mts';
import { englishOf, msg } from './say.mts';
import { measureEntryKeys } from '../../core/dataEngine/measures/measureEntry.mts';
import type { Msg, MsgValue } from './say.mts';
// What a model table's recipe brings to the roles that read it (modelReads).
import '../warehouse/modelContract.mts';

const nodeRequire = createRequire(import.meta.url);

type Gate = { roleAllows: (o: unknown, role: string) => boolean; actionRoleAccess: (def: unknown, id: string, role: string) => { allowed: boolean } };
const gate = (): Gate => nodeRequire('../runGateRules.js') as Gate;

const stable = (v: unknown): string => JSON.stringify(v ?? null, (_k, x: unknown) => (isObject(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));
/** A value from the app in a sentence: in quotes as plain text. */
const quoted = (v: unknown): string => `“${String(v ?? '').replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim().slice(0, 80)}”`;
const bookOf = (names?: NameBook): NameBook => names ?? mergeBooks(null, null);

function line(code: string, direction: Direction, role: string | null, subject: string, words: Msg): ContractLine {
    return { key: `${code}:${role ?? '-'}:${subject}`, code, direction, role, subject, text: englishOf(words), msg: words };
}

/** The entries of `after` that `before` lacks or holds otherwise; nothing when `before` was built without this input. */
function changedEntries<T>(before: unknown, after: unknown, same: (a: T, b: T) => boolean = (a, b) => stable(a) === stable(b)): Array<[string, T]> {
    if (!isObject(before) || !isObject(after)) return [];
    return Object.entries(after as Record<string, T>).filter(([k, v]) => !Object.hasOwn(before, k) || !same((before as Record<string, T>)[k], v));
}

/** The entries of the lists of `after` that the same list of `before` lacks. */
function newInLists(before: unknown, after: unknown): Array<[string, string]> {
    if (!isObject(before) || !isObject(after)) return [];
    const out: Array<[string, string]> = [];
    for (const [k, list] of Object.entries(after)) {
        const had = new Set(Array.isArray(before[k]) ? before[k] as string[] : []);
        for (const v of Array.isArray(list) ? list as string[] : []) if (!had.has(v)) out.push([k, v]);
    }
    return out;
}

/** A connection's keys that say nothing about what it reaches: its words for people, its mail hook (input 2), its state. */
const CONNECTOR_WORDS: ReadonlySet<string> = new Set(['name', 'label', 'description', 'icon', 'color', 'notes', 'onNewRecord', 'syncState']);
const connectorsOf = (model: unknown): Obj[] => (isObject(model) ? listOf(model.connectors) : []).filter((c): c is Obj => isObject(c) && typeof c.id === 'string');
const nameOf = (o: Obj): string => String(o.name || o.label || o.id || '');

// 1. The connections of the model: what each does, without its mail hook (input 2) and its state.
registerContractInput({
    name: 'connectors',
    build: (_def, model) => Object.fromEntries(connectorsOf(model).map((c) => {
        // What it reaches and does, not what it is called: a new name asks nothing.
        const rest = Object.fromEntries(Object.entries(c).filter(([k]) => !CONNECTOR_WORDS.has(k)));
        // The freshness goal of a source says how soon a late table is told, never what it reaches.
        if (isObject(rest.load)) rest.load = Object.fromEntries(Object.entries(rest.load).filter(([k]) => k !== 'freshness'));
        return [String(c.id), { name: nameOf(c), hash: stable(rest) }];
    })),
    compare: (before, after) => changedEntries<{ name: string; hash: string }>(before, after, (a, b) => a.hash === b.hash)
        .map(([id, c]) => line('connector_runnable', 'weaker', null, `connector:${id}`, msg('studio_golive.connector_runnable', { connector: quoted(c.name) }))),
});

// 2. A connection's action for every arriving mail, run as the owner.
registerContractInput({
    name: 'mailboxHooks',
    build: (_def, model) => Object.fromEntries(connectorsOf(model).filter((c) => isObject(c.onNewRecord)).map((c) => {
        const hook = c.onNewRecord as Obj;
        return [String(c.id), { name: nameOf(c), actionId: String(hook.actionId ?? ''), hash: stable(hook) }];
    })),
    compare: (before, after, names) => changedEntries<{ name: string; actionId: string; hash: string }>(before, after, (a, b) => a.hash === b.hash)
        .map(([id, h]) => line('mailbox_hook', 'weaker', null, `hook:${id}`, msg('studio_golive.mailbox_hook', { connector: quoted(h.name), action: actionValue(h.actionId, bookOf(names)) }))),
});

// 3. Each role's row rule on each table: one replaced by another (input key "table\u0000role").
registerContractInput({
    name: 'rowRules',
    build: (_def, model) => {
        const out: Record<string, string> = {};
        for (const t of indexTables(model).tables) {
            const rules = isObject(t.access) && isObject((t.access as Obj).rowFilters) ? (t.access as Obj).rowFilters as Obj : {};
            for (const [role, rule] of Object.entries(rules)) out[`${tableKeyOf(t)}\u0000${role}`] = stable(rule);
        }
        return out;
    },
    compare: (before, after, names) => {
        if (!isObject(before)) return [];
        return changedEntries<string>(before, after).filter(([k]) => Object.hasOwn(before, k)).map(([k]) => {
            const [table, role] = k.split('\u0000');
            return line('row_rule_changed', 'weaker', role, `${table}.rule`, msg('studio_golive.row_rule_changed', { role: roleValue(role, bookOf(names)), table: tableValue(table, bookOf(names)) }));
        });
    },
});

// 4. The owner's Studio documents each role reaches (the document pool of appDocuments/pool.mts).
registerContractInput({
    name: 'documents',
    build: (def, model) => {
        const { documentPool } = nodeRequire('../appDocuments/pool.mts') as typeof import('../appDocuments/pool.mts');
        const g = gate();
        const out: Record<string, string[]> = {};
        for (const role of roleKeysOf(def, model)) {
            const pool = documentPool((isObject(def) ? def : {}) as never, { visible: (o: unknown) => g.roleAllows(o, role), actionAllowed: (id: string) => g.actionRoleAccess(def, id, role).allowed } as never);
            out[role] = [...[...pool.ids].map((id) => `document:${id}`), ...[...pool.folderIds].map((id) => `folder:${id}`)].sort();
        }
        return out;
    },
    compare: (before, after, names) => newInLists(before, after).map(([role, ref]) => {
        const [kind, id] = [ref.slice(0, ref.indexOf(':')), ref.slice(ref.indexOf(':') + 1)];
        return line('document_reached', 'weaker', role, ref, msg(`studio_golive.${kind}_reached`, { role: roleValue(role, bookOf(names)), document: quoted(id) }));
    }),
});

// 5. A table linked to a Studio table, and how (its rows and rights come from that table).
registerContractInput({
    name: 'linkedTables',
    build: (_def, model) => Object.fromEntries(indexTables(model).tables
        .filter((t) => isObject(t.source) && (t.source as Obj).kind === 'datatable')
        .map((t) => [tableKeyOf(t), stable(t.source)])),
    compare: (before, after, names) => changedEntries<string>(before, after).map(([table, source]) => {
        const mode = (JSON.parse(source) as Obj).mode;
        return line('linked_table', 'weaker', null, `${table}.source`, msg('studio_golive.linked_table', { table: tableValue(table, bookOf(names)), mode: quoted(mode ?? 'read') }));
    }),
});

/** A value of a step as it reads: the text of a fixed value, else its short JSON. */
const stepValue = (v: unknown): string => (isObject(v) && v.kind === 'static' ? String(v.value ?? '') : typeof v === 'string' ? v : stable(v));
/** The values of these keys of a step (a list per entry). */
const valuesAt = (step: Obj, keys: string[]): unknown[] => keys.flatMap((k) => (Array.isArray(step[k]) ? step[k] as unknown[] : step[k] !== undefined ? [step[k]] : []));

const APPROVAL_PEOPLE = /^(approver|assignee|finalApprover|escalateTo|escalation$)/;

/** Per kind of step: what it reaches beyond the effects, as "kind:value" entries. */
const REACH: Record<string, (step: Obj) => string[]> = {
    send_email: (step) => valuesAt(step, ['to', 'cc', 'bcc']).map((v) => `mail:${stepValue(v)}`),
    // A delivery of a report: each recipient is a person it reaches (a new one is a line), and so is the screen it carries.
    send_view: (step) => [...valuesAt(step, ['recipients']).map((v) => `mail:${stepValue(v)}`), ...(typeof step.screenId === 'string' && step.screenId ? [`report:${step.screenId}`] : [])],
    // Who decides and who it escalates to (actionExecutor/approvalStep.js): every approver, assignee,
    // final approver and escalation key, each person or group its own entry.
    request_approval: (step) => valuesAt(step, Object.keys(step).filter((k) => APPROVAL_PEOPLE.test(k))).map((v) => `approval:${stepValue(v)}`),
    fill_document: (step) => valuesAt(step, ['documentId', 'templateDocumentId', 'source']).map((v) => `document:${stepValue(v)}`),
    copy_document: (step) => valuesAt(step, ['documentId', 'templateDocumentId', 'source']).map((v) => `document:${stepValue(v)}`),
    ai_browse: (step) => valuesAt(step, ['url', 'allowedDomains']).map((v) => `browse:${stepValue(v)}`),
};

/** What a step reaches beyond the effects, as entries "kind:value". */
function stepReach(step: Obj, out: Set<string>): void {
    for (const entry of REACH[String(step.kind)]?.(step) ?? []) out.add(entry);
    if (step.webSearch) out.add('web:');
}

// 7. What each action reaches beyond the effects.
registerContractInput({
    name: 'actionReach',
    build: (def) => Object.fromEntries(actionsOf(def).map(([id, action]) => {
        const out = new Set<string>();
        walkSteps(action, (step) => stepReach(step, out));
        return [id, [...out].sort()];
    })),
    compare: (before, after, names) => newInLists(before, after).map(([id, entry]) => {
        const kind = entry.slice(0, entry.indexOf(':'));
        const value = entry.slice(entry.indexOf(':') + 1);
        const values: Record<string, MsgValue> = { action: actionValue(id, bookOf(names)), value: quoted(value) };
        return line('action_reach', 'weaker', null, `${id}:${entry}`, msg(`studio_golive.action_reach_${kind}`, values));
    }),
});

/** What a placed code component reads: each records or measures binding of its queries and its values. */
function codeReadsOf(node: Obj, model: unknown): string[] {
    const props = isObject(node.props) ? node.props : {};
    const bindings = [props.queries, props.values].flatMap((v) => (isObject(v) ? Object.values(v) : [])).filter(isObject);
    const byRef = indexTables(model).byRef;
    const out = new Set<string>();
    for (const b of bindings) {
        const table = typeof b.tableId === 'string' ? b.tableId : '';
        if (b.kind === 'records' && table) out.add(`table:${tableKeyOf(byRef.get(table) ?? { key: table })}`);
        if (b.kind === 'measures') for (const name of measureEntryKeys(b.measures)) out.add(`measure:${name}`);
    }
    return [...out];
}

/** The table a measure counts, by the measure's key or id (the key of the table), or null. */
function measureTable(model: unknown, name: string): string | null {
    const m = (isObject(model) ? listOf(model.measures) : []).find((x) => isObject(x) && (x.key === name || x.id === name));
    const table = isObject(m) ? m.table : null;
    return typeof table === 'string' ? tableKeyOf(indexTables(model).byRef.get(table) ?? { key: table }) : null;
}

/**
 * The tables a visual's own read reads: the table of a records, record or aggregate binding, the
 * tables of the measures of a measures binding (a matrix names its own), a saved dataset by its id.
 */
function tablesReadBy(props: Obj, model: unknown): string[] {
    const source = isObject(props.source) ? props.source : null;
    const measures = Array.isArray(props.matrixMeasures) && props.matrixMeasures.length ? props.matrixMeasures : source?.kind === 'measures' ? source.measures : [];
    const out = measureEntryKeys(measures).map((name) => measureTable(model, name)).filter((t): t is string => !!t);
    if (source && typeof source.tableId === 'string' && source.tableId) out.push(tableKeyOf(indexTables(model).byRef.get(source.tableId) ?? { key: source.tableId }));
    if (source?.kind === 'dataset' && typeof source.datasetId === 'string' && source.datasetId) out.push(source.datasetId);
    return out;
}

/** What a visual offers as a download: "export:<table>" for each table its own read reads. */
function exportEntries(props: Obj, model: unknown): string[] {
    if (props.exportable !== true) return [];
    return [...new Set(tablesReadBy(props, model))].map((table) => `export:${table}`);
}

/**
 * What a report screen's parts offer on a table: a filter bar that lists the values of a field
 * ("values:<table>.<path>"), a chart over measures that lists the rows behind a number ("rows:<table>"),
 * and a visual that can be downloaded ("export:<table>").
 */
function reportReadsOf(node: Obj, model: unknown): string[] {
    const props = isObject(node.props) ? node.props : {};
    const out = new Set<string>(exportEntries(props, model));
    if (node.type === 'filter_bar') {
        for (const f of listOf(props.fields).filter(isObject)) {
            const table = f.type === 'dimension' && typeof f.measure === 'string' ? measureTable(model, f.measure) : null;
            if (table && typeof f.path === 'string' && f.path) out.add(`values:${table}.${f.path}`);
        }
    }
    const source = props.source;
    if (node.type === 'chart' && isObject(source) && source.kind === 'measures') {
        for (const name of measureEntryKeys(source.measures)) {
            const table = measureTable(model, name);
            if (table) out.add(`rows:${table}`);
        }
    }
    return [...out];
}

type Parts = { names: Record<string, string>; screenOf: Record<string, string>; screens: Record<string, string[]>; byRole: Record<string, string[]>; codeReads: Record<string, string[]>; reportReads: Record<string, string[]> };

/** Every section and component of the definition with the roles that see it (within its screen and containers), and its screen. */
function partsOf(def: unknown, roles: string[], model?: unknown): Parts {
    const g = gate();
    const names: Record<string, string> = {};
    const codeReads: Record<string, string[]> = {};
    const reportReads: Record<string, string[]> = {};
    const screenOf: Record<string, string> = {};
    const screens: Record<string, string[]> = Object.fromEntries(roles.map((r) => [r, []]));
    const byRole: Record<string, string[]> = Object.fromEntries(roles.map((r) => [r, []]));
    const isPart = (v: unknown): v is Obj => isObject(v) && typeof v.id === 'string' && (typeof v.type === 'string' || Array.isArray(v.children));
    const walk = (node: Obj, seen: string[], screenId: string): void => {
        for (const x of [...listOf(node.children), ...listOf(node.sections)]) {
            if (!isPart(x)) continue;
            const id = String(x.id);
            const props = isObject(x.props) ? x.props : {};
            // A code component goes by the component it shows: that is what the builder named.
            names[id] = String((x.type === 'code_component' && props.component) || props.label || props.title || props.text || x.type || 'section');
            if (x.type === 'code_component') codeReads[id] = codeReadsOf(x, model);
            const offered = reportReadsOf(x, model);
            if (offered.length) reportReads[id] = offered;
            screenOf[id] = screenId;
            const now = seen.filter((r) => g.roleAllows(x, r));
            for (const r of now) byRole[r].push(id);
            walk(x, now, screenId);
        }
    };
    for (const screen of (isObject(def) ? listOf(def.screens) : []).filter(isObject)) {
        const seen = roles.filter((r) => g.roleAllows(screen, r));
        for (const r of seen) screens[r].push(String(screen.id));
        walk(screen, seen, String(screen.id));
    }
    return { names, screenOf, screens, byRole, codeReads, reportReads };
}

// 8. The sections and components each role sees: a part both versions have, on a screen the role
// saw before (a screen it newly opens is a line of its own), that it now sees and did not.
registerContractInput({
    name: 'partVisibility',
    build: (def, model) => {
        const { codeReads: _reads, reportReads: _offered, ...parts } = partsOf(def, roleKeysOf(def, model), model);
        return parts;
    },
    compare: (before, after, names) => {
        if (!isObject(before) || !isObject(after) || !isObject(before.screens)) return [];
        const had = isObject(before.names) ? before.names : {};
        const screenOf = isObject(after.screenOf) ? after.screenOf : {};
        const sawScreen = (role: string, id: string): boolean => listOf((before.screens as Obj)[role]).includes(screenOf[id]);
        return newInLists(before.byRole, after.byRole).filter(([role, id]) => Object.hasOwn(had, id) && sawScreen(role, id)).map(([role, id]) =>
            line('part_visible', 'weaker', role, `part:${id}`, msg('studio_golive.part_visible', { role: roleValue(role, bookOf(names)), part: quoted((after.names as Obj)[id]) })));
    },
});

// 9. The app's own switches.
const SWITCHES = ['serverScope', 'allowedLinkHosts', 'aiWebSearch', 'aiBrowsing'] as const;
const switchValue = (v: unknown): unknown => (v === null || v === undefined || v === false || (Array.isArray(v) && !v.length) || (isObject(v) && !Object.keys(v).length) ? null : v);
registerContractInput({
    name: 'appSwitches',
    build: (def) => Object.fromEntries(SWITCHES.map((k) => [k, stable(switchValue(isObject(def) ? def[k] : undefined))])),
    compare: (before, after) => changedEntries<string>(before, after).map(([k]) => line('app_switch', 'weaker', null, `app:${k}`, msg(`studio_golive.app_switch_${k}`))),
});

// 10. What each placed code component reads, per role that sees it: "<node>|table:<key>" or "<node>|measure:<name>".
registerContractInput({
    name: 'codeReads',
    build: (def, model) => {
        const parts = partsOf(def, roleKeysOf(def, model), model);
        const reads = Object.fromEntries(Object.entries(parts.byRole).map(([role, ids]) => [role, ids.flatMap((id) => (parts.codeReads[id] ?? []).map((r) => `${id}|${r}`)).sort()]));
        const components = Object.fromEntries(Object.keys(parts.codeReads).map((id) => [id, parts.names[id]]));
        return { reads, components };
    },
    compare: (before, after, names) => {
        if (!isObject(before) || !isObject(after)) return [];
        const components = isObject(after.components) ? after.components : {};
        return newInLists(before.reads, after.reads).map(([role, entry]) => {
            const [node, ref] = entry.split('|');
            const [kind, value] = [ref.slice(0, ref.indexOf(':')), ref.slice(ref.indexOf(':') + 1)];
            const what = kind === 'table' ? tableValue(value, bookOf(names)) : value;
            return line('code_read', 'weaker', role, `code:${node}:${ref}`, msg(`studio_golive.code_read_${kind}`, { role: roleValue(role, bookOf(names)), what: quoted(what), component: quoted(components[node]) }));
        });
    },
});

// 11. What a report screen offers per role: the values of a field in a filter, the rows behind a number.
registerContractInput({
    name: 'reportReads',
    build: (def, model) => {
        const parts = partsOf(def, roleKeysOf(def, model), model);
        return Object.fromEntries(Object.entries(parts.byRole).map(([role, ids]) => [role, ids.flatMap((id) => parts.reportReads[id] ?? []).sort()]));
    },
    compare: (before, after, names) => newInLists(before, after).map(([role, entry]) => {
        const kind = entry.slice(0, entry.indexOf(':'));
        const [table, ...path] = entry.slice(entry.indexOf(':') + 1).split('.');
        const values: Record<string, MsgValue> = { role: roleValue(role, bookOf(names)), table: tableValue(table, bookOf(names)), field: quoted(path.join('.')) };
        return line(`report_${kind}`, 'weaker', role, `report:${entry}`, msg(`studio_golive.report_${kind}`, values));
    }),
});

// 12. The releases of the organisation's libraries the app's code pins: a pin that is new or moved to another
// release changes the code every viewer runs, so it is a line; an unchanged app asks nothing.
registerContractInput({
    name: 'codeLibraries',
    build: (def) => {
        const code = isObject(def) && isObject(def.code) ? def.code : {};
        return isObject(code.libraries) ? Object.fromEntries(Object.entries(code.libraries).filter(([, v]) => typeof v === 'string')) : {};
    },
    compare: (before, after) => changedEntries<string>(before, after).map(([name]) => line('code_library', 'weaker', null, `library:${name}`, msg('studio_golive.code_library', { library: quoted(name) }))),
});
