/**
 * The training record (AI literacy, EU AI Act art. 4) as CSV or PDF for the compliance owner, next to the ISO 7.2
 * training view (isoProcess.js mounts this router). Per person: the courses finished in the period and the
 * assigned ones still open. The same file as GET /ai/learning/training-record (usecases/trainingRecordFile.mts).
 *
 *   GET /iso/training/record?format=csv|pdf&from&to&locale
 */

import { createRequire } from 'node:module';
import type { Request, RequestHandler, Response, Router } from 'express';
import { sendTrainingRecord, type RecordQuery, type TrainingRecordFile } from '../../usecases/trainingRecordFile.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const { validate } = nodeRequire('../../core/http/validate.js') as { validate: (schemas: Record<string, unknown>) => RequestHandler };
const { queryOf } = nodeRequire('../../core/http/schemaParts.js') as {
    queryOf: <S extends import('zod').ZodRawShape>(shape: S, subject?: string) => import('zod').ZodType;
};
const { z } = nodeRequire('../../utils/zod.js') as { z: typeof import('zod').z };

const TrainingRecordQuery = queryOf({
    format: z.enum(['csv', 'pdf'], { error: () => 'format is "csv" or "pdf".' }),
    from: z.iso.date({ error: () => 'from is a date written as YYYY-MM-DD.' }).optional(),
    to: z.iso.date({ error: () => 'to is a date written as YYYY-MM-DD.' }).optional(),
    locale: z.string().max(16).optional(),
}, 'The training record');

export interface TrainingRecordRouteDeps {
    requireAuth?: RequestHandler;
    requirePermission?: (permission: string) => RequestHandler;
    resolveOrgId?: (req: Request) => Promise<string>;
    makeFile?: TrainingRecordFile;
}

export function createTrainingRecordRouter(deps: TrainingRecordRouteDeps = {}): Router {
    const perms = nodeRequire('../../auth/permissions.js') as { requireAuth: RequestHandler; requirePermission: (permission: string) => RequestHandler };
    const requireAuth = deps.requireAuth || perms.requireAuth;
    const requirePermission = deps.requirePermission || perms.requirePermission;
    const resolveOrgId = deps.resolveOrgId || (nodeRequire('./shared.js') as { resolveOrgId: (req: Request) => Promise<string> }).resolveOrgId;
    const router = express.Router();
    router.get('/iso/training/record', requireAuth, requirePermission('admin_compliance'), validate({ query: TrainingRecordQuery }), async (req: Request, res: Response) => {
        const orgId = await resolveOrgId(req);
        const query = req.query as unknown as RecordQuery & { locale?: string };
        await sendTrainingRecord(res, orgId, query, query.locale || 'en', deps.makeFile);
    });
    return router;
}
