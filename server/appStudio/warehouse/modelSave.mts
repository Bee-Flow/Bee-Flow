/**
 * Saving a data model for the warehouse's model-table actions (links, splits, make-model, history,
 * summaries): the store's answer as an HTTP answer. A refusal always carries its reasons: the
 * validation errors, or the column change the migration cannot make in place, or the values that
 * cannot convert, or the database's own refusal. A 422 without a reason left the screen with nothing
 * to say.
 */
import { createRequire } from 'node:module';
import type { ModelApp, ModelDeps } from './modelTables.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors') as { HttpError: new (status: number, code: string, message: string, details?: unknown) => Error };

type Obj = Record<string, unknown>;
const str = (v: unknown, dflt = ''): string => (typeof v === 'string' ? v : dflt);

/** What the data model store answers to a save (stores/studioAppData/dataModel.js saveDataModelIn). */
export type SaveResult = {
    ok: boolean; errors?: string[]; conflict?: boolean; notFound?: boolean;
    conversionUnsupported?: boolean; conversionRefused?: boolean; conversions?: unknown[];
    migrationFailed?: boolean; failure?: { message?: string };
};

type Conversion = { table?: unknown; field?: unknown; from?: unknown; to?: unknown; unconvertible?: unknown };

/** The sentences of a save the store refused: its validation errors, or what its migration could not do. */
export function refusalErrors(out: SaveResult): string[] {
    if (out.errors?.length) return out.errors.map(String);
    const where = (c: Conversion): string => `${str(c.table)}.${str(c.field)}`;
    const conversions = (out.conversions ?? []) as Conversion[];
    if (out.conversionUnsupported) return conversions.map((c) => `The column ${where(c)} cannot change from ${str(c.from)} to ${str(c.to)} in place.`);
    if (out.conversionRefused) return conversions.map((c) => `${Number(c.unconvertible ?? 0)} values of ${where(c)} cannot become ${str(c.to)}.`);
    if (out.migrationFailed) return [str(out.failure?.message, 'The database refused the change.')];
    return ['The data model could not be saved.'];
}

export type ModelSnapshot = { model: Obj | null; version?: number };

export async function readSnapshot(app: ModelApp, deps: ModelDeps, expectedVersion?: number): Promise<ModelSnapshot> {
    const snapshot: ModelSnapshot = deps.getSnapshot ? await deps.getSnapshot(app) : { model: await deps.getModel(app) };
    if (expectedVersion !== undefined && snapshot.version !== expectedVersion) {
        throw new HttpError(409, 'conflict', 'The data model changed. Review the current version and retry.');
    }
    return snapshot;
}

export async function saveOrThrow(app: ModelApp, model: Obj, deps: Pick<ModelDeps, 'saveModel'>, expectedVersion?: number): Promise<void> {
    const out = await deps.saveModel(app, model, expectedVersion);
    if (out.conflict) throw new HttpError(409, 'conflict', 'The data model changed meanwhile. Load it again and retry.');
    if (out.notFound) throw new HttpError(404, 'app_not_found', 'This app has no data model of yours.');
    if (out.ok) return;
    const errors = refusalErrors(out);
    throw new HttpError(422, 'invalid_recipe', errors[0] ?? 'The data model could not be saved.', { errors: errors.slice(0, 10) });
}
