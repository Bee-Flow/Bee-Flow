/**
 * Refresh a file source in place. The owner checks an app attachment against the saved mapping,
 * then selects it for subsequent loads. No source columns, row data or personal values are returned
 * by this operation. Existing field ids, privacy choices, load policy and consumers stay intact.
 */
import { createRequire } from 'node:module';
import { isRawTable, loadSources } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { FILE_ROW_NUMBER } from './fileSourceRules.mts';
import { inspectRows } from './inspectSource.mts';
import { keyOfRow, rawFieldsOf } from './rawRows.mts';
import { trialRead } from './trialRun.mts';
import { realWizardDeps, type WizardDeps } from './wizard.mts';
import type { Draft, ToolApp } from './toolDeps.mts';
import type { SourcePage } from './loadRun.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors') as typeof import('../../core/http/errors.js');
type Obj = Record<string, unknown>;
const isObject = (value: unknown): value is Obj => !!value && typeof value === 'object' && !Array.isArray(value);
export type FileUpdate = {
    attachmentId: string; format: string; fileName: string;
    action: 'review' | 'save'; expectedVersion?: number;
};

function staleReview() {
    return new HttpError(409, 'review_outdated', 'The data model changed. Review the file again before saving.');
}

function planUpdate(model: Obj | null, sourceId: string, input: FileUpdate) {
    const source = loadSources(model).find((s) => s.id === sourceId && s.kind === 'file');
    const load = source?.load;
    const tables = Array.isArray(model?.tables) ? model.tables.filter(isObject) : [];
    const table = isObject(load) && tables.find((t) => t.id === load.target && isRawTable(t));
    if (!source || !isObject(load) || !isObject(source.file) || !table || !Array.isArray(model?.connectors)) {
        throw new HttpError(404, 'source_not_found', 'No file source with this id.');
    }
    const { attachmentId, format, fileName } = input;
    const next = { ...source, file: { ...source.file, attachmentId, format, fileName } };
    const connectors = model.connectors.map((s: unknown) => isObject(s) && s.id === sourceId ? next : s);
    return { next, model: { ...model, connectors }, load, fields: rawFieldsOf(table, load) };
}

async function firstPage(app: ToolApp, plan: ReturnType<typeof planUpdate>, deps: WizardDeps): Promise<SourcePage> {
    try {
        return await deps.tools.reader(plan.next, app, plan.load)(null, null);
    } catch {
        throw new HttpError(422, 'source_read_failed', 'Check the file type, sheet and header of the new file.');
    }
}

function duplicateKeys(rows: Obj[], keys: string[]) {
    const seen = new Set<string>();
    let count = 0;
    for (const row of rows) {
        const key = keyOfRow(row, keys);
        if (key === null) continue;
        if (seen.has(key)) count += 1;
        seen.add(key);
    }
    return count;
}

/** A bounded trial of the existing mapping. Only contract keys and counts leave this function. */
async function review(page: SourcePage, { fields, load }: ReturnType<typeof planUpdate>) {
    const trial = await trialRead(async () => page, fields, load, inspectRows());
    const rows = page.rows.slice(0, trial.read);
    const keys = Array.isArray(load.key) ? load.key.map(String) : [];
    const mapped = new Set(fields.map((f) => f.key));
    const present = new Set(rows.flatMap((r) => Object.keys(r)));
    const extra = [...present].filter((k) => !mapped.has(k) && k !== FILE_ROW_NUMBER).length;
    const missing = [...mapped].filter((key) => !present.has(key));
    const duplicates = duplicateKeys(rows, keys);
    return {
        read: trial.read, accepted: trial.rows, rejected: trial.rejected, more: trial.more,
        keys, missing, extra, duplicates, reconciles: load.deletes === 'reconcile',
        compatible: trial.rows > 0 && !missing.length && !trial.missingKey.length,
    };
}

/** The review and the write both check ownership, availability, the file and the current mapping. */
export async function updateSourceFile(app: ToolApp, sourceId: string, input: FileUpdate, deps: WizardDeps = realWizardDeps()) {
    const gate = await deps.tools.availability(app.organizationId ?? null);
    if (!gate.ok) throw new HttpError(409, gate.code, gate.message);
    const { model, version } = await deps.getSaved(app);
    const plan = planUpdate(model, sourceId, input);
    if (version === null || (input.action === 'save' && input.expectedVersion !== version)) throw staleReview();
    if (!(await deps.tools.hasFile(app, input.attachmentId))) throw new HttpError(422, 'file_required', 'Upload a file to this app first.');
    const summary = await review(await firstPage(app, plan, deps), plan);
    if (input.action === 'review') return { ...summary, version, saved: false };
    if (!summary.compatible) throw new HttpError(422, 'file_incompatible', 'The file does not match the saved table.');
    const draft: Draft = { appId: app.id, userId: app.userId, orgId: app.organizationId ?? null, dataModel: model, dataModelVersion: version };
    // A reviewer approved that exact mapping. Even a conflict mid-read needs a fresh review.
    const result = await deps.tools.persist(draft, plan.model, () => ({ error: 'review_outdated' }));
    if (result.error === 'review_outdated') throw staleReview();
    if (!result.ok) throw new HttpError(409, 'save_refused', 'Could not change the file of this source.');
    await deps.tools.audit('studio_wh_source_saved', { type: 'studio_app', id: app.id, orgId: app.organizationId ?? null }, app.userId,
        { sourceId, tableId: String(plan.load.target), created: false, fileChanged: true }).catch(() => {});
    return { ...summary, version: result.version, saved: true };
}
