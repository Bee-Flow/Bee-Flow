/**
 * App Studio: Access and privacy of an app, mounted at /api/studio-apps beside the warehouse routes
 * (index.js). The owner's alone, as every warehouse route: anyone else gets the uniform 404 of an
 * unknown app, and manage_apps is asked as for every authoring route. None of them needs the
 * warehouse switch on: an app whose warehouse was turned off still shows who reads what, and a
 * person can still be erased from what was loaded.
 *
 *   GET  /:id/warehouse/privacy                 200 { grid, columns, tables }: the app's tables against its roles
 *        (what each role reads, the row rule, the hidden columns), and the register of personal columns: kind,
 *        why (marked, by its name, inherited), who reads it, where it travels, how long it is kept
 *        (appStudio/warehouse/privacy/personalRegister.mts). Access itself is changed where it always was.
 *   POST /:id/warehouse/privacy/view-as         { role } | { userId }  200 { role, member, tables }: per table the rows a
 *        role or a member of the app reads of how many there are, and the columns hidden from them; counts by the
 *        read runner of every screen (privacy/accessView.mts), never a row; audited; its own limiter
 *        (STUDIO_WH_VIEW_AS_RPM), as every call counts each table twice. 404 member_not_found, 400 unknown_role
 *   POST /:id/warehouse/privacy/scan            { tableId }  200 { tableId, sampled, proposals, unchecked }: the scan for personal
 *        data over a sample of loaded rows, for the columns nobody decided about; kinds and counts, never a value
 *   POST /:id/warehouse/privacy/marks           { tableId, column, decision: "personal" | "not_personal" }  200: the decision, saved
 *        through the source's settings; audited. 409 no_source
 *   POST /:id/warehouse/privacy/erasure/preview { subject }  200 { tables, rows, outside }: where an erase of the person would
 *        reach, counted (privacy/erasureRequest.mts); audited with counts, never the value
 *   POST /:id/warehouse/privacy/erasure         { subject, confirmed: true }  200 the receipt { receiptId, at, tables, models,
 *        rows, rejects, outside }: the person erased from every table of loaded data by the existing erase; audited
 */

import { createRequire } from 'node:module';
import { AppParams, defaultDeps, defaultGates, idOf, owned, userIdOf, type Handler, type LimiterName, type WarehouseRouteDeps } from './studioWarehouse.mts';
import type { ViewAsDeps } from '../appStudio/warehouse/privacy/accessView.mts';
import type { RegisterDeps } from '../appStudio/warehouse/privacy/personalRegister.mts';
import type { ErasureDeps } from '../appStudio/warehouse/privacy/erasureRequest.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const { validate } = nodeRequire('../core/http/validate.js') as { validate: (schemas: Record<string, unknown>) => Handler };
const { bodyOf, worded, z } = nodeRequire('../core/http/schemaParts.js') as typeof import('../core/http/schemaParts.js');

const VIEW_TEXT = 'Send role (a role of the app) or userId (a member of the app), not both.';
const ViewAsBody = bodyOf({
    role: idOf('role is the key of a role of the app.').optional(),
    userId: idOf('userId is the id of a member of the app.').optional(),
}, 'Viewing as someone').refine((b) => (b.role === undefined) !== (b.userId === undefined), { message: VIEW_TEXT });
const ScanBody = bodyOf({ tableId: idOf('tableId is the id of a table of loaded data of the app.') }, 'A scan for personal data');
const DECISION_TEXT = 'decision is "personal" (mark the column) or "not_personal" (the scan stops proposing it).';
const MarkBody = bodyOf({
    tableId: idOf('tableId is the id of a table of loaded data of the app.'),
    column: idOf('column is the key of a column of that table.'),
    decision: z.enum(['personal', 'not_personal'], { error: DECISION_TEXT }),
}, 'A decision about personal data');
const SUBJECT_TEXT = 'subject is the value that identifies the person (an e-mail address, a customer number), at most 500 characters.';
const subject = worded(SUBJECT_TEXT).trim().min(1, SUBJECT_TEXT).max(500, SUBJECT_TEXT);
const PreviewBody = bodyOf({ subject }, 'Looking for a person to erase');
const EraseBody = bodyOf({ subject, confirmed: z.literal(true, { error: 'confirmed is true: the owner confirmed the erase.' }) }, 'Erasing a person');

export type PrivacyRouteDeps = WarehouseRouteDeps & {
    viewAsDeps?: ViewAsDeps;
    registerDeps?: RegisterDeps;
    erasureDeps?: ErasureDeps;
};

type ViewModule = typeof import('../appStudio/warehouse/privacy/accessView.mts');
type RegisterModule = typeof import('../appStudio/warehouse/privacy/personalRegister.mts');
type ErasureModule = typeof import('../appStudio/warehouse/privacy/erasureRequest.mts');

/** The router, with its gates and work injectable for a test (`gates` stands for every route's). */
export function warehousePrivacyRouter({ deps = defaultDeps(), gates }: { deps?: PrivacyRouteDeps; gates?: Handler[] } = {}) {
    const app = express.Router();
    const gated = (limiter: LimiterName): Handler[] => gates ?? defaultGates(limiter);
    const json = express.json({ limit: '64kb' });
    const view = () => nodeRequire('../appStudio/warehouse/privacy/accessView.mts') as ViewModule;
    const register = () => nodeRequire('../appStudio/warehouse/privacy/personalRegister.mts') as RegisterModule;
    const erasure = () => nodeRequire('../appStudio/warehouse/privacy/erasureRequest.mts') as ErasureModule;
    const regDeps = () => deps.registerDeps ?? register().realRegisterDeps();
    app.get('/:id/warehouse/privacy', ...gated('read'), validate({ params: AppParams }),
        owned(deps, async (a, _req, res) => { res.json(register().personalRegister(await regDeps().getModel(a))); }));
    app.post('/:id/warehouse/privacy/view-as', ...gated('view_as'), json, validate({ params: AppParams, body: ViewAsBody }),
        owned(deps, async (a, req, res) => { res.json(await view().viewAs(a, req.body as { role?: string; userId?: string }, userIdOf(req), deps.viewAsDeps)); }));
    app.post('/:id/warehouse/privacy/scan', ...gated('run'), json, validate({ params: AppParams, body: ScanBody }),
        owned(deps, async (a, req, res) => { res.json(await register().scanTable(a, String((req.body as { tableId: string }).tableId), deps.registerDeps)); }));
    app.post('/:id/warehouse/privacy/marks', ...gated('change'), json, validate({ params: AppParams, body: MarkBody }),
        owned(deps, async (a, req, res) => { res.json(await register().decideColumn(a, req.body as { tableId: string; column: string; decision: 'personal' | 'not_personal' }, userIdOf(req), deps.registerDeps)); }));
    app.post('/:id/warehouse/privacy/erasure/preview', ...gated('erase'), json, validate({ params: AppParams, body: PreviewBody }),
        owned(deps, async (a, req, res) => { res.json(await erasure().previewErasure(a, (req.body as { subject: string }).subject, userIdOf(req), deps.erasureDeps)); }));
    app.post('/:id/warehouse/privacy/erasure', ...gated('erase'), json, validate({ params: AppParams, body: EraseBody }),
        owned(deps, async (a, req, res) => { res.json(await erasure().eraseErasure(a, (req.body as { subject: string }).subject, userIdOf(req), deps.erasureDeps)); }));
    return app;
}

export const studioWarehousePrivacyRouter = warehousePrivacyRouter();
