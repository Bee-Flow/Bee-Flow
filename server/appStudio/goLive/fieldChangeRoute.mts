/**
 * THE CHANGE ROUTE of a field the live version reads: change its type, make it required or unique,
 * or give it another stored rule, without breaking the version that is live while the change is
 * made. Under the `block` policy this is the only way (./modelGate.mts refuses the change in place
 * and offers this route); under `warn` and `off` it is the safe way.
 *
 *   1 add       a new field with the new type next to the old one, and a derive rule that keeps it
 *               current from the old one on every write (appStudio/derive/deriveSync.mts): the live
 *               version still writes the old field, and each write fills the new one
 *   2 fill      a backfill job runs the rule over the rows the table holds (deriveBackfill.mts)
 *   3 switch    once the job that ran the table's current rules is done (and no write waits for the
 *               stale pass): the draft reads and writes the new field wherever it used the old one
 *               (./definitionSwitch.mts; the draft version it wrote is kept, 0 when it changed
 *               nothing), and the rule becomes onlyOnWrite (derive/deriveShape.mts):
 *               it fills the new field only for a write of the old field, never in a run over the
 *               whole table, so what the new version writes into the new field stays
 *               The measures of the model move with it. What still reads the old field after the
 *               switch (the code of a code component, a saved test, anything the switch could not
 *               write) is answered by name (./fieldChangePlaces.mts) and the finish waits until it no
 *               longer does, or the owner says they changed a code component or a test (`handled`).
 *   4 publish   the owner publishes the draft; the watch after the go-live starts (./watch.mts)
 *   5 finish    once the live version holds the switch and no longer reads the old field, and the
 *               watch of that publication is green (no watch to wait for when the switch changed no
 *               draft, none started, or STUDIO_APP_WATCH_HOURS=0; the list answers what it waits for
 *               and until when, ./fieldChangeWords.mts finishWaitOf): the
 *               rule and the old field go, the old values into a restore point (./restorePoints.mts),
 *               and the new field gets its rules (required, unique) in the same save: a derive target
 *               cannot carry them (the validator refuses it), and a write of the old version must not
 *               be refused for a rule it does not know
 *
 * A stored rule change (a stored computed field with a new expression) needs no rule and no job:
 * the database fills the new computed field when it is added.
 *
 * The route does not start next to a running job or sync on the same table (409 table_busy), nor
 * twice for one field. Every answer counts rows and names fields; no row value is in it.
 *
 * Its saves go through the check of a published app's model save (./modelGate.mts): a stop gives
 * the removed new field its reason, and the finish (the new field gets the rules of the change
 * while the live version reads it) is recognised by the gate from the stored route itself.
 */

import { createRequire } from 'node:module';
import { randomBytes } from 'node:crypto';
import { fieldRefsOf } from './fieldRefs.mts';
import { misfitMeasure, switchDefinition, switchMeasures } from './definitionSwitch.mts';
import { newFieldOf, ruleOf, withTable } from './fieldChangeModel.mts';
import { leftAfterSwitch, placesOf, placesWithMoves } from './fieldChangePlaces.mts';
import type { Place } from './fieldChangePlaces.mts';
import { countValue, finishWaitOf, stepsOf } from './fieldChangeWords.mts';
import type { FinishWait, Step } from './fieldChangeWords.mts';
import { englishOf, msg } from './say.mts';
import type { Msg, MsgValue } from './say.mts';
import { typeValue } from './names.mts';
import type { FieldChangeRow } from '../../stores/studioAppData/fieldChangeStore.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors') as { HttpError: new (status: number, code: string, message: string, details?: unknown) => Error };

export type { FinishWait, Place, Step };

import { defaultRouteDeps, onePoll } from './fieldChangeDeps.mts';
import type { App, Field, FieldChange, Model, Obj, RouteDeps, Table } from './fieldChangeDeps.mts';

export type { App, FieldChange, RouteDeps };
export { newFieldOf, onePoll, ruleOf };

type DryRun = Awaited<ReturnType<RouteDeps['dryRun']>>;
type Job = Awaited<ReturnType<RouteDeps['job']>>;

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const tablesOf = (m: Model): Table[] => (Array.isArray(m.tables) ? m.tables : []).filter((t): t is Table => isObj(t) && typeof t.id === 'string' && Array.isArray(t.fields));
const nameOf = (f: Field): string => f.name || f.key;
const quoted = (name: string): string => `“${name}”`;

/** Types a derive rule can fill (derive/deriveShape.mts DERIVE_TARGET_TYPES). */
const FILLABLE = new Set(['text', 'richtext', 'number', 'date', 'datetime', 'bool', 'select', 'multiselect']);

/** A refusal said as a key with values (namespace studio_tests): the panel shows it in the person's language. */
function refuse(status: number, code: string, key: string, values?: Record<string, MsgValue>, extra: Obj = {}): never {
    const m = msg(key, values);
    throw new HttpError(status, code, englishOf(m), { msg: m, ...extra });
}

/** The table and the field the route names, in the model as it is. */
function locate(model: Model, tableId: string, fieldId: string): { table: Table; field: Field } {
    const table = tablesOf(model).find((t) => t.id === tableId);
    const field = table?.fields.find((f) => f.id === fieldId);
    if (!table || !field) refuse(404, 'field_not_found', 'studio_tests.fc_err_field_not_found');
    return { table, field };
}

function checkChange(field: Field, change: FieldChange): void {
    const type = change.computed ? 'computed' : (change.type || field.type);
    if (!change.computed && !FILLABLE.has(String(type))) refuse(422, 'change_unsupported', 'studio_tests.fc_err_unsupported', { type: typeValue(String(type)) });
    const nothing = !change.type && change.required === undefined && change.unique === undefined && !change.computed;
    if (nothing || (change.type === field.type && !change.computed && change.required === field.required && change.unique === field.unique)) {
        refuse(422, 'change_empty', 'studio_tests.fc_err_empty');
    }
}

/** Where the field sits: its table by id and key, the field by id and key. */
const spotOf = (table: Table, field: Field) => ({ tableId: table.id, tableKey: table.key, fieldId: field.id, fieldKey: field.key });

/**
 * Every place of the app that reads the field: the draft, the model's measures, the code, the tests;
 * with `to`, each says whether the switch to that key moves it.
 */
async function placesFor(app: App, at: { def: unknown; model: Model; table: Table; field: Field; to?: string }, deps: RouteDeps): Promise<Place[]> {
    const [code, tests] = await Promise.all([deps.codeTexts(app, at.def), deps.tests(app)]);
    const input = { def: at.def, model: at.model, spot: spotOf(at.table, at.field), code, tests };
    return at.to ? placesWithMoves(input, at.to) : placesOf(input);
}

// ── Propose ────────────────────────────────────────────────────────────────

export type ProposeInput = { tableId: string; fieldId: string; change: FieldChange };
export type Proposal = {
    tableId: string; table: string; field: string; fieldName: string; newField: { key: string; type: string; name: string };
    /** Rows of the table; with a value now; of those, how many fit the new type and how many do not; places that read it. */
    counts: { rows: number; values: number; fit: number; wontFit: number; places: number };
    /** The places that read the field, by name; those with `moves: false` the switch cannot move. */
    places: Place[];
    summary: Msg; liveReads: boolean; busy: boolean; open: FieldChangeRow | null; steps: Step[];
};

function proposalCounts(run: DryRun | null, places: Place[]): Proposal['counts'] {
    const fit = run?.wouldChange ?? 0;
    const wontFit = run?.errors ?? 0;
    return { rows: run?.total ?? 0, values: fit + wontFit, fit, wontFit, places: places.length };
}

function summaryOf(c: Proposal['counts']): Msg {
    return msg('studio_tests.fc_summary', {
        rows: countValue('rows', c.rows), withValue: countValue('with_value', c.values), fit: countValue('fit', c.fit),
        misfit: countValue('misfit', c.wontFit), places: countValue('places', c.places),
    });
}

/** The steps of the route with their counts, nothing written. */
export async function proposeFieldChange(app: App, input: ProposeInput, deps: RouteDeps = defaultRouteDeps()): Promise<Proposal> {
    const meta = await deps.getModel(app);
    const model = meta?.model ?? { tables: [] };
    const { table, field } = locate(model, input.tableId, input.fieldId);
    checkChange(field, input.change);
    const nf = newFieldOf(table, field, input.change, 'fld_proposed');
    const rule = ruleOf(field, nf, 'dr_proposed');
    const draftTable = { ...table, fields: [...table.fields, nf] };
    const run = rule ? await deps.dryRun({ app, model: withTable(model, table.id, () => draftTable), table: draftTable }, [rule], table) : null;
    const [live, draft, busy, open] = await Promise.all([
        deps.live(app), deps.getDraft(app), deps.busy(app, model, table.key), deps.changes.openChangeOf(deps.db(), app.id, table.id, field.id),
    ]);
    const places = await placesFor(app, { def: draft, model, table, field, to: nf.key }, deps);
    const counts = proposalCounts(run, places);
    const liveReads = !!live?.isPublished && fieldRefsOf(live.publishedDefinition, model).some((r) => r.table === table.key && r.field === field.key);
    const steps = stepsOf({
        field: nameOf(field), newField: nameOf(nf), newType: String(nf.type), computed: nf.type === 'computed', counts,
        rules: { required: input.change.required === true, unique: input.change.unique === true }, watchHours: deps.watchHours(), keepDays: deps.keepDays(),
    });
    return {
        tableId: table.id, table: table.key, field: field.key, fieldName: nameOf(field), newField: { key: nf.key, type: String(nf.type), name: nameOf(nf) },
        counts, places, summary: summaryOf(counts), liveReads, busy, open, steps,
    };
}

// ── Start, switch, finish ──────────────────────────────────────────────────

type SaveAs = { version: number | null; actorId: string; reasons?: Obj[] };

/** The reason a route gives for a field it removes: kept by key with its values, so it reads in the reader's language. */
function routeReason(name: string, key: string, values: Record<string, MsgValue>): Obj {
    const reasonMsg = msg(key, values);
    return { kind: 'field', name, reason: englishOf(reasonMsg), reasonMsg };
}

async function saved(app: App, model: Model, as: SaveAs, deps: RouteDeps): Promise<number> {
    const out = await deps.save(app, model, { expectedVersion: as.version, convertTypes: true, goLive: { acks: [], reasons: as.reasons ?? [], actorId: as.actorId } });
    if (out.conflict) refuse(409, 'conflict', 'studio_tests.fc_err_conflict');
    if (out.invalid) refuse(422, 'invalid', 'studio_tests.fc_err_invalid', undefined, { errors: out.errors });
    if (!out.ok) refuse(422, 'change_refused', 'studio_tests.fc_err_refused');
    return Number(out.version);
}

export type StartInput = ProposeInput & { actorId: string };

/** Steps 1 and 2: the new field and its rule are saved and the job that fills it starts. */
export async function startFieldChange(app: App, input: StartInput, deps: RouteDeps = defaultRouteDeps()): Promise<{ change: FieldChangeRow; jobId: string | null; finished?: Promise<void> }> {
    const meta = await deps.getModel(app);
    if (!meta) refuse(404, 'field_not_found', 'studio_tests.fc_err_field_not_found');
    const { table, field } = locate(meta.model, input.tableId, input.fieldId);
    checkChange(field, input.change);
    if (await deps.changes.openChangeOf(deps.db(), app.id, table.id, field.id)) refuse(409, 'change_in_progress', 'studio_tests.fc_err_in_progress', { field: quoted(nameOf(field)) });
    if (await deps.busy(app, meta.model, table.key)) refuse(409, 'table_busy', 'studio_tests.fc_err_table_busy', { table: quoted(table.name || table.key) });
    const nf = newFieldOf(table, field, input.change);
    const rule = ruleOf(field, nf);
    const next = withTable(meta.model, table.id, (t) => ({ ...t, fields: [...t.fields, nf], ...(rule ? { derive: [...(Array.isArray(t.derive) ? t.derive : []), rule] } : {}) }));
    await saved(app, next, { version: meta.modelVersion, actorId: input.actorId }, deps);
    const id = `fc_${randomBytes(8).toString('hex')}`;
    await deps.changes.insertChange(deps.db(), {
        id, appId: app.id, tableId: table.id, fromFieldId: field.id, toFieldId: nf.id, ruleId: rule ? String(rule.id) : '', change: input.change as Obj, createdBy: input.actorId,
    });
    let started: { jobId: string; finished?: Promise<void> } | null = null;
    if (rule) {
        // The job runs over the table as the save stored it: the hash of its rules is what the switch compares.
        const stored = (await deps.getModel(app))?.model ?? next;
        const savedTable = (tablesOf(stored).find((t) => t.id === table.id) ?? tablesOf(next).find((t) => t.id === table.id)) as Table;
        started = await deps.startFill({ app, model: stored, table: savedTable });
        await deps.changes.setJob(deps.db(), app.id, id, started.jobId);
    }
    const change = await deps.changes.getChange(deps.db(), app.id, id) as FieldChangeRow;
    return { change, jobId: started?.jobId ?? null, ...(started?.finished ? { finished: started.finished } : {}) };
}

type Route = { row: FieldChangeRow; model: Model; version: number; table: Table; from: Field; to: Field };

function routeIn(row: FieldChangeRow, meta: { model: Model; modelVersion: number } | null): Route | null {
    const model = meta?.model ?? { tables: [] };
    const table = tablesOf(model).find((t) => t.id === row.tableId);
    const from = table?.fields.find((f) => f.id === row.fromFieldId);
    const to = table?.fields.find((f) => f.id === row.toFieldId);
    return table && from && to ? { row, model, version: meta?.modelVersion ?? 0, table, from, to } : null;
}

async function routeOf(app: App, id: string, step: FieldChangeRow['step'], deps: RouteDeps): Promise<Route> {
    const row = await deps.changes.getChange(deps.db(), app.id, id);
    if (!row) refuse(404, 'change_not_found', 'studio_tests.fc_err_not_found');
    if (row.step !== step) refuse(409, 'change_step', 'studio_tests.fc_err_moved_on');
    const r = routeIn(row, await deps.getModel(app));
    if (!r) refuse(409, 'change_fields_gone', 'studio_tests.fc_err_fields_gone');
    return r;
}

const switchSpecOf = (r: Route) => ({ tableId: r.table.id, tableKey: r.table.key, from: { id: r.from.id, key: r.from.key }, to: { key: r.to.key } });

/** Where the fill of a route stands: running, done (and the rules it ran are the table's now), or failed. */
export type FillState = { state: 'running' | 'filled' | 'again' | 'failed'; job: Job };

/**
 * The newest job is done AND the last finished one ran the rules the table has now (its rule
 * among them), and no write is waiting for the stale pass: an older job of the table does not
 * count, nor a route whose fill job never started.
 */
async function fillStateOf(app: App, r: Route, deps: RouteDeps): Promise<FillState> {
    if (!r.row.ruleId) return { state: 'filled', job: null };
    const job = await deps.job(app, r.table);
    const pending = job?.status === 'done' ? await deps.pending(app, r.table) : null;
    if (job && job.status === 'done' && pending && !pending.rulesChanged && !pending.stale) return { state: 'filled', job };
    if (job?.status === 'failed') return { state: 'failed', job };
    return { state: pending?.rulesChanged ? 'again' : 'running', job };
}

async function assertFilled(app: App, r: Route, deps: RouteDeps): Promise<void> {
    const fill = await fillStateOf(app, r, deps);
    if (fill.state === 'filled') return;
    refuse(409, 'change_not_filled', fill.state === 'running' ? 'studio_tests.fc_err_not_filled' : 'studio_tests.fc_err_fill_again', { newField: quoted(nameOf(r.to)) });
}

/** The data model with the rule set to fill on a write of the old field only, and its measures moved to the new field. */
function switchedModel(r: Route): { model: Model; measures: string[] } {
    const ruled = !r.row.ruleId ? r.model : withTable(r.model, r.table.id, (t) => ({
        ...t, derive: (Array.isArray(t.derive) ? t.derive : []).map((d) => (isObj(d) && d.id === r.row.ruleId ? { ...d, onlyOnWrite: true } : d)),
    }));
    const out = switchMeasures(ruled, switchSpecOf(r));
    return { model: out.model as Model, measures: out.moved };
}

export type SwitchOutcome = { change: FieldChangeRow; places: number; moved: Place[]; unmoved: Place[] };

/** Step 3: once the job is done, the draft switches to the new field; the answer names what moved and what did not. */
export async function switchFieldChange(app: App, id: string, actorId: string, deps: RouteDeps = defaultRouteDeps()): Promise<SwitchOutcome> {
    const r = await routeOf(app, id, 'filling', deps);
    await assertFilled(app, r, deps);
    const before = await placesFor(app, { def: await deps.getDraft(app), model: r.model, table: r.table, field: r.from, to: r.to.key }, deps);
    // From now on the draft (and, once published, the live version) writes the new field itself:
    // the rule fills it only for a write of the old field, never in a run over the whole table.
    // The measures read the new field from now: the rule keeps it current for the live version too.
    const next = switchedModel(r);
    const misfit = misfitMeasure(next.model, next.measures);
    if (misfit) {
        refuse(422, 'measure_value_misfit', 'studio_tests.fc_err_measure_value', {
            measure: quoted(String(misfit.name || misfit['key'] || misfit.id)), field: quoted(nameOf(r.from)), type: typeValue(String(r.to.type)),
        });
    }
    if (r.row.ruleId || next.measures.length) await saved(app, next.model, { version: r.version, actorId }, deps);
    let places = next.measures.length;
    let draft: unknown = null;
    const written = await deps.rewriteDraft(app, (def) => {
        const out = switchDefinition(def, switchSpecOf(r), r.model);
        places += out.changed;
        draft = out.definition;
        return out.definition;
    });
    // The version of the draft that holds the switch; 0: the draft did not change, no publication has to carry it.
    const switchedVersion = written && places > next.measures.length ? Number(written.version) : 0;
    if (!await deps.changes.switchChange(deps.db(), app.id, id, switchedVersion)) refuse(409, 'change_step', 'studio_tests.fc_err_moved_on');
    // Whatever still reads the old field, of every kind: the switch could not write it.
    const left = await placesFor(app, { def: draft, model: next.model, table: r.table, field: r.from }, deps);
    const leftKeys = new Set(left.map((p) => `${p.kind}:${p.id}`));
    return {
        change: await deps.changes.getChange(deps.db(), app.id, id) as FieldChangeRow, places,
        moved: before.filter((p) => !leftKeys.has(`${p.kind}:${p.id}`)), unmoved: left,
    };
}

/**
 * What the finish of a switched route waits for (./fieldChangeWords.mts finishWaitOf), from the
 * stores. `handled`: the code components and tests (`kind:id`) the owner says they changed.
 */
async function finishWait(app: App, r: Route, deps: RouteDeps, handled: readonly string[] = []): Promise<FinishWait | null> {
    const [live, draft, watch] = await Promise.all([deps.live(app), deps.getDraft(app), deps.latestWatch(app.id)]);
    const liveReadsOld = !!live?.isPublished && fieldRefsOf(live.publishedDefinition, r.model).some((x) => x.table === r.table.key && x.field === r.from.key);
    return finishWaitOf({
        field: nameOf(r.from), liveReadsOld, published: !!live?.isPublished, publishedVersion: live?.publishedVersion ?? null,
        unmoved: leftAfterSwitch(await placesFor(app, { def: draft, model: r.model, table: r.table, field: r.from }, deps), handled),
        watchHours: deps.watchHours(), watch, switchedAt: r.row.switchedAt, switchedVersion: r.row.switchedVersion,
    });
}

const WAIT_CODES: Readonly<Record<FinishWait['kind'], string>> = Object.freeze({
    publish: 'change_not_published', places: 'change_places_left', watch: 'change_watch_pending', alerted: 'change_watch_alerted',
});

/**
 * Step 5: after the publication and a green watch, the rule and the old field go (a restore point
 * keeps its values) and the new field gets its rules. `handled`: the code components and tests
 * (`code:<name>`, `test:<id>`) the owner says they changed.
 */
export async function finishFieldChange(app: App, id: string, actorId: string, deps: RouteDeps = defaultRouteDeps(), handled: readonly string[] = []): Promise<{ change: FieldChangeRow }> {
    const r = await routeOf(app, id, 'switched', deps);
    const waits = await finishWait(app, r, deps, handled);
    if (waits) throw new HttpError(409, WAIT_CODES[waits.kind], waits.text, { msg: waits.msg, wait: waits });
    const rules: Obj = {};
    if (r.row.change.required === true) rules.required = true;
    if (r.row.change.unique === true) rules.unique = true;
    const next = withTable(r.model, r.table.id, (t) => ({
        ...t,
        fields: t.fields.filter((f) => f.id !== r.from.id).map((f) => (f.id === r.to.id ? { ...f, ...rules } : f)),
        ...(Array.isArray(t.derive) ? { derive: t.derive.filter((d) => !(isObj(d) && d.id === r.row.ruleId)) } : {}),
    }));
    const reason = routeReason(`${r.table.key}.${r.from.key}`, 'studio_removed_names.field_replaced', { to: String(r.to.key) });
    await saved(app, next, { version: r.version, actorId, reasons: [reason] }, deps);
    await deps.changes.moveChange(deps.db(), app.id, id, 'switched', 'done');
    return { change: await deps.changes.getChange(deps.db(), app.id, id) as FieldChangeRow };
}

/** Stops a route before the switch: the new field and its rule go again. */
export async function cancelFieldChange(app: App, id: string, actorId: string, deps: RouteDeps = defaultRouteDeps()): Promise<{ change: FieldChangeRow }> {
    const r = await routeOf(app, id, 'filling', deps);
    const job = r.row.ruleId ? await deps.job(app, r.table) : null;
    if (job?.status === 'running') refuse(409, 'table_busy', 'studio_tests.fc_err_job_running');
    const next = withTable(r.model, r.table.id, (t) => ({
        ...t,
        fields: t.fields.filter((f) => f.id !== r.to.id),
        ...(Array.isArray(t.derive) ? { derive: t.derive.filter((d) => !(isObj(d) && d.id === r.row.ruleId)) } : {}),
    }));
    // The new field was in the model; its removal carries a reason, as every removed name does under the check.
    const reason = routeReason(`${r.table.key}.${r.to.key}`, 'studio_removed_names.field_change_stopped', { from: String(r.from.key) });
    await saved(app, next, { version: r.version, actorId, reasons: [reason] }, deps);
    await deps.changes.moveChange(deps.db(), app.id, id, 'filling', 'cancelled');
    return { change: await deps.changes.getChange(deps.db(), app.id, id) as FieldChangeRow };
}

/**
 * Where an open route stands, for the panel: `filling` with the state of its job, or `switched`
 * with what the finish waits for (null: it may finish now). A closed route has no status.
 */
export type ChangeStatus = { fill?: FillState['state']; waits?: FinishWait | null; moved?: Place[] };
export type ListedChange = FieldChangeRow & { status?: ChangeStatus };

/** A switched route: what the finish waits for, and the places of the draft that read the new field now (what the switch moved). */
async function switchedStatus(app: App, r: Route, deps: RouteDeps): Promise<ChangeStatus> {
    const [waits, moved] = await Promise.all([
        finishWait(app, r, deps),
        deps.getDraft(app).then((def) => placesFor(app, { def, model: r.model, table: r.table, field: r.to }, deps)),
    ]);
    return { waits, moved };
}

async function statusOf(app: App, row: FieldChangeRow, meta: { model: Model; modelVersion: number } | null, deps: RouteDeps): Promise<ChangeStatus | undefined> {
    if (row.step !== 'filling' && row.step !== 'switched') return undefined;
    const r = routeIn(row, meta);
    if (!r) return undefined;
    return row.step === 'filling' ? { fill: (await fillStateOf(app, r, deps)).state } : switchedStatus(app, r, deps);
}

/** The routes of an app, newest first; an open one with its status. */
export async function listFieldChanges(app: App, routeDeps: RouteDeps = defaultRouteDeps()): Promise<ListedChange[]> {
    const deps = onePoll(routeDeps);
    const rows = await deps.changes.listChanges(deps.db(), app.id);
    if (!rows.some((r) => r.step === 'filling' || r.step === 'switched')) return rows;
    const meta = await deps.getModel(app);
    return Promise.all(rows.map(async (row) => {
        const status = await statusOf(app, row, meta, deps);
        return status ? { ...row, status } : row;
    }));
}
