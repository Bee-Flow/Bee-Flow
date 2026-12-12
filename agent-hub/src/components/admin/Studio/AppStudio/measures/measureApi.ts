/**
 * What the Models tab sends when a person changes a measure, a variant or the calendar by hand.
 * Only routes that exist: the data model save (PUT /schema, the save the data model panel and the
 * builder's measure tools use, which checks a measure and asks to confirm a change of the
 * calendar's zone; for a builder, whose route that is not, the same change object by object through
 * PUT /data-model/parts), and the data batch for the numbers of a measure before it is saved
 * (measurePreview.ts) and of a variant of a saved measure. The saved datasets that keep the variants go through bi/useDatasets.
 */
import { apiJson } from '@/api/typedRequest';
import { errorStatus } from '@/utils/caughtError';
import { saveModelObjects } from '../collab/modelObjects';
import { studioAppsApi } from '../studioAppsApi';
import type { Msg } from '../tests/sayMsg';
import type { MeasureModel } from './measuresModel';
import { PREVIEW_MONTHS } from './measureEdit';
import { enginePgRequired } from '../tables/engineGate';
import type { EnginePgRequired } from '../tables/engineGate';
import { answeredFromOf, previewLines } from './measurePreview';
import type { Preview, PreviewAnswers, PreviewPlan, PreviewRow } from './measurePreview';

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * One line of the check of the live app that a save needs confirmed: a change of the calendar's
 * zone, a measure a role can now see. `text` is the server's English, `msg` the same sentence as a
 * key with values (tests/sayMsg.ts says it in the person's language).
 */
export interface AckLine { key: string; text: string; msg?: Msg }

const isMsg = (m: unknown): m is Msg => isObject(m) && typeof m['key'] === 'string';

export type ModelSaveAnswer =
    | { ok: true; definition?: unknown; definitionVersion?: number }
    | { ok: false; needsAck: AckLine[]; error: string }
    | { ok: false; error: string; errors?: string[]; engine?: EnginePgRequired };

function refusal(res: Obj): ModelSaveAnswer {
    const goLive = isObject(res.goLive) ? res.goLive : null;
    const error = typeof res.error === 'string' && res.error ? res.error : '';
    if (res.code === 'golive.needs_ack' && goLive && Array.isArray(goLive.lines)) {
        const lines = goLive.lines.filter(isObject).filter((l) => l.need === 'ack').map((l) => ({ key: String(l.key), text: String(l.text ?? ''), ...(isMsg(l.msg) ? { msg: l.msg } : {}) }));
        if (lines.length) return { ok: false, needsAck: lines, error };
    }
    // Measures and the calendar need the app's data on Postgres (server appStudio/engineGate.mts).
    const engine = enginePgRequired(res);
    if (engine) return { ok: false, error, engine };
    const errors = Array.isArray(res.errors) ? res.errors.map((e) => (isObject(e) && typeof e.message === 'string' ? e.message : String(e))) : undefined;
    return { ok: false, error, ...(errors?.length ? { errors } : {}) };
}

const MEASURE_ID = /^msr_[a-z0-9]{4,}$/;
const KEY = /^[a-z][a-z0-9_]{0,62}$/;

function hex6(): string {
    let s = '';
    // nosemgrep: ajinabraham.njsscan.crypto.crypto_node.node_insecure_random_generator -- a local id for a new measure, not a secret or a token
    while (s.length < 6) s += Math.floor(Math.random() * 16).toString(16);
    return s;
}

/**
 * The measures with the id and key the whole save gives a new one (server
 * appStudio/dataModel/measureCanonical.mts): the object save stores a measure as it is sent.
 */
function withMeasureIds(model: MeasureModel): MeasureModel {
    if (!Array.isArray(model.measures)) return model;
    const ids = new Set<string>();
    const keys = new Set<string>();
    const measures = model.measures.map((raw) => {
        if (!isObject(raw)) return raw;
        const m: Obj = { ...raw };
        if (typeof m.id !== 'string' || !MEASURE_ID.test(m.id) || ids.has(m.id)) m.id = `msr_${hex6()}`;
        ids.add(m.id as string);
        if (typeof m.key !== 'string' || !KEY.test(m.key)) {
            const slug = String(m.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 63);
            const base = KEY.test(slug) ? slug : `measure_${(m.id as string).slice(4)}`;
            let key = base;
            for (let n = 2; keys.has(key); n += 1) key = `${base}_${n}`.slice(0, 63);
            m.key = key;
        }
        keys.add(m.key as string);
        return m;
    });
    return { ...model, measures } as MeasureModel;
}

const sameCalendar = (a: MeasureModel, b: MeasureModel): boolean => JSON.stringify(a.calendar ?? null) === JSON.stringify(b.calendar ?? null);

/**
 * The same change saved object by object (collab/modelObjects.ts), the way a builder saves the
 * data model: the whole save is the owner's route. A measure is the builder's own work; the
 * calendar is no object of its own, so only the whole save (the owner) changes it.
 */
async function saveByObjects(appId: string, loaded: MeasureModel, edited: MeasureModel, acks: string[]): Promise<ModelSaveAnswer> {
    if (!sameCalendar(loaded, edited)) return { ok: false, error: '' };
    const out = await saveModelObjects(appId, loaded as Obj, withMeasureIds(edited) as Obj, acks.length ? { goLiveAcks: acks } : {});
    if (out.ok) return { ok: true };
    if ('conflictParts' in out) return { ok: false, error: out.error };
    if ('invalid' in out) return refusal({ error: out.error, errors: out.errors });
    return refusal({ ...(out.refusal ?? {}), error: out.error });
}

/**
 * Change the data model and save it: read it as it is now, apply `change`, save it at that
 * version. When someone saved in between, it is read and changed once more, so their change stays.
 * `acks` are the lines of the check the person confirmed. Where the whole save is not this
 * person's (403, 404: a builder), the change is saved object by object.
 */
export async function saveModelChange(appId: string, change: (model: MeasureModel) => MeasureModel, acks: string[] = []): Promise<ModelSaveAnswer> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
        const read = await studioAppsApi.getSchema(appId) as { model?: unknown; modelVersion?: number } | null;
        const model = isObject(read?.model) ? read.model as MeasureModel : { tables: [] };
        const edited = change(model);
        const res = await studioAppsApi.saveSchema(appId, edited as Obj, read?.modelVersion ?? null, acks.length ? { goLiveAcks: acks } : {}).catch((err: unknown) => {
            const status = errorStatus(err);
            if (status === 403 || status === 404) return null;
            throw err;
        }) as Obj | null;
        if (!res) return saveByObjects(appId, model, edited, acks);
        if (res.ok) {
            return { ok: true, ...(res.definition ? { definition: res.definition } : {}), ...(typeof res.definitionVersion === 'number' ? { definitionVersion: res.definitionVersion } : {}) };
        }
        if (res.conflict === true && typeof res.currentVersion === 'number' && attempt === 0) continue;
        return refusal(res);
    }
    return { ok: false, error: '' };
}

export type { Preview,  } from './measurePreview';

const num = (v: unknown): number | null => {
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
    return null;
};

/** The answers of one batch, in the order of its reads; a refused read throws its sentence. */
/** Whether a read was answered with "the app's calendar is being built" (measureRead.mts): it reads in a moment. */
export function calendarBuilding(err: unknown): boolean {
    return !!err && typeof err === 'object' && (err as { code?: unknown }).code === 'calendar_building';
}

async function batchResults(appId: string, reads: Obj[], signal?: AbortSignal): Promise<Obj[]> {
    const body = await apiJson<'POST /api/studio-apps/{id}/data/batch', { results?: unknown }>('POST /api/studio-apps/{id}/data/batch', {
        params: { id: appId }, body: { reads }, init: { signal },
    });
    const results = Array.isArray(body.results) ? body.results.filter(isObject) : [];
    const failed = results.find((r) => r.ok !== true || !isObject(r.data));
    if (failed || results.length !== reads.length) {
        // The read's code and details go along: an app still on SQLite is told how to move (useModelSave.previewErrorText).
        throw Object.assign(new Error(failed && typeof failed.error === 'string' ? failed.error : 'The numbers could not be read.'), failed ? { code: failed.code, details: failed.details } : {});
    }
    return results;
}

/** The numbers of a measure in its panel (measurePreview.previewPlan): one batch of reads. */
export async function previewNumbers(appId: string, plan: PreviewPlan, signal?: AbortSignal): Promise<Preview> {
    const results = await batchResults(appId, plan.reads, signal);
    const answers: PreviewAnswers = {};
    results.forEach((r, i) => {
        const data = r.data as Obj;
        answers[String(r.id ?? plan.reads[i].id)] = (Array.isArray(data.rows) ? data.rows : []).filter(isObject);
    });
    const from = results.map((r) => answeredFromOf(r.data)).find((a) => a !== null) ?? null;
    return { ...previewLines(plan, answers), ...(from ? { answeredFrom: from } : {}) };
}

/** The numbers of a variant of a saved measure: one measures read through the data batch, the latest months. */
export async function previewMeasureRead(appId: string, descriptor: Obj, signal?: AbortSignal): Promise<Preview> {
    const [first] = await batchResults(appId, [{ id: 'preview', ...descriptor }], signal);
    const data = first.data as Obj;
    const columns = Array.isArray(data.columns) ? data.columns.filter(isObject) : [];
    const by = columns.find((c) => c.kind === 'by');
    const measure = columns.find((c) => c.kind === 'measure');
    if (!measure) return { rows: [], percent: false };
    const rows: PreviewRow[] = (Array.isArray(data.rows) ? data.rows : []).filter(isObject).map((r) => {
        const period = by && r[String(by.key)] != null ? String(r[String(by.key)]) : null;
        return { period, value: num(r[String(measure.key)]), kind: period ? 'period' : by ? 'undated' : 'total' };
    });
    const from = answeredFromOf(data);
    return { rows: rows.slice(-PREVIEW_MONTHS), percent: measure.show === 'share' || measure.show === 'changePct', ...(from ? { answeredFrom: from } : {}) };
}

/** One measures read through the data batch, as it answers: its columns and rows. */
export interface MeasureTable { columns: Obj[]; rows: Obj[] }

export async function readMeasureTable(appId: string, read: Obj, signal?: AbortSignal): Promise<MeasureTable> {
    const [first] = await batchResults(appId, [{ id: 'table', ...read }], signal);
    const data = first.data as Obj;
    return { columns: Array.isArray(data.columns) ? data.columns.filter(isObject) : [], rows: Array.isArray(data.rows) ? data.rows.filter(isObject) : [] };
}

/**
 * One number per read, by the read's id, through one data batch; a read that is refused (a
 * calculation over several tables, an app without a calendar) is left out instead of failing the
 * others.
 */
export async function readCurrentValues(appId: string, reads: Obj[], signal?: AbortSignal): Promise<Record<string, number | null>> {
    if (!reads.length) return {};
    const body = await apiJson<'POST /api/studio-apps/{id}/data/batch', { results?: unknown }>('POST /api/studio-apps/{id}/data/batch', {
        params: { id: appId }, body: { reads }, init: { signal },
    });
    const out: Record<string, number | null> = {};
    for (const r of Array.isArray(body.results) ? body.results.filter(isObject) : []) {
        const data = isObject(r.data) ? r.data : null;
        if (r.ok !== true || !data || typeof r.id !== 'string') continue;
        const row = Array.isArray(data.rows) && isObject(data.rows[0]) ? data.rows[0] : null;
        out[r.id] = row ? num(row[r.id]) : null;
    }
    return out;
}

/** A page of the rows behind a number (server appStudio/measureReport.mts runMeasureRows). */
export interface RowsPage {
    columns: Array<{ key: string; type: 'number' | 'date' | 'bool' | 'text'; label: string }>;
    rows: Obj[];
    total: number;
    truncated: boolean;
}

const ROW_TYPES: readonly string[] = ['number', 'date', 'bool', 'text'];

/** A column of a rows answer: a key, one of the four types and a label. */
function isRowsColumn(c: unknown): c is RowsPage['columns'][number] {
    return isObject(c) && typeof c.key === 'string' && typeof c.label === 'string' && typeof c.type === 'string' && ROW_TYPES.includes(c.type);
}

export async function readRowsPage(appId: string, read: Obj, offset: number, signal?: AbortSignal): Promise<RowsPage> {
    const [first] = await batchResults(appId, [{ id: 'rows', ...read, kind: 'measureRows', ...(offset ? { offset } : {}) }], signal);
    const data = first.data as Obj;
    return {
        columns: Array.isArray(data.columns) ? data.columns.filter(isRowsColumn) : [],
        rows: Array.isArray(data.rows) ? data.rows.filter(isObject) : [],
        total: typeof data.total === 'number' ? data.total : 0,
        truncated: data.truncated === true,
    };
}
