/**
 * The data model's own version (`model.modelVersion`), and the refusal of a model that a newer
 * installation wrote.
 *
 * vocabularySince.js holds DATA_MODEL_VERSION, the newest version this installation reads. A model
 * whose `modelVersion` is a number above it may hold words this installation does not know: a
 * save, an app import, a template and a Solution install all refuse it with 422
 * `data_model_newer`, before anything is written, and never lower it to a version that is known
 * here. A missing `modelVersion` is the base (1).
 *
 * Pure, apart from the error class.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { DATA_MODEL_VERSION } = nodeRequire('./vocabularySince.js') as { DATA_MODEL_VERSION: number };
const { HttpError } = nodeRequire('../../http/errors.js') as {
    HttpError: new (status: number, code: string, message: string) => Error & { status: number; code: string };
};

export { DATA_MODEL_VERSION };

/** The code of the refusal, in a 422 body, a store result and a Solution finding. */
export const DATA_MODEL_NEWER = 'data_model_newer';

/** The `modelVersion` a model says it needs, or null when it says none (or nothing readable). */
function versionOf(model: unknown): number | null {
    if (!model || typeof model !== 'object' || Array.isArray(model)) return null;
    const v = (model as { modelVersion?: unknown }).modelVersion;
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** True when `model` was written by an installation that knows a newer data model than this one. */
export function isDataModelNewer(model: unknown): boolean {
    const v = versionOf(model);
    return v !== null && v > DATA_MODEL_VERSION;
}

export function dataModelNewerMessage(model: unknown): string {
    const v = versionOf(model);
    return `This data model was made with a newer version of Bee Flow (data model version ${v === null ? '?' : String(v)}; `
        + `this installation reads up to ${DATA_MODEL_VERSION}). Update Bee Flow to use it.`;
}

/**
 * Why work of a newer installation is refused, or null: a definition it already found too new
 * (`definitionRefused`, with its message from `definitionMessage`), else a newer data model.
 */
export function newerWorkMessage(definitionRefused: unknown, definitionMessage: () => string, model: unknown): string | null {
    if (definitionRefused) return definitionMessage();
    return isDataModelNewer(model) ? dataModelNewerMessage(model) : null;
}

/** The 422 a route throws for such a model. */
export function dataModelNewerError(model: unknown): Error {
    return new HttpError(422, DATA_MODEL_NEWER, dataModelNewerMessage(model));
}

/** The body of that 422, for a route that answers by hand. */
export function dataModelNewerBody(model: unknown): { error: string; code: string } {
    return { error: dataModelNewerMessage(model), code: DATA_MODEL_NEWER };
}

/**
 * The 422 body for an imported file (an app archive or a template file) whose
 * `template.dataModel` is newer, or null. An import route asks this before it reads the file any
 * further, so the refusal is the same 422 as a save's and not a generic "could not be imported".
 */
export function importedModelNewerBody(envelope: unknown): { error: string; code: string } | null {
    if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) return null;
    const template = (envelope as { template?: unknown }).template;
    if (!template || typeof template !== 'object' || Array.isArray(template)) return null;
    const model = (template as { dataModel?: unknown }).dataModel;
    return isDataModelNewer(model) ? dataModelNewerBody(model) : null;
}
