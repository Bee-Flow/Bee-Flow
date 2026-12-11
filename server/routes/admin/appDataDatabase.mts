/**
 * Where App Studio keeps app data, for the platform admin (super admin only).
 *
 *   GET /api/admin/app-data-database   stores/appDataDbStatus.mts appDataDatabaseStatus(): whether app
 *                                      data has a database of its own and whether it answers, the
 *                                      apps per database, the warehouse data still in the core
 *                                      database with its warning, the user check, and whether
 *                                      model tables may be turned on
 *
 * Counts and settings only. Built by a factory so the test hands in the gate and the status.
 */

import { createRequire } from 'node:module';
import type { RequestHandler, Response, Router } from 'express';
import type { AppDataStatus } from '../../stores/appDataDbStatus.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const { unavailable } = nodeRequire('../../core/http/errors') as { unavailable: (code: string, message: string) => Error };

export interface AppDataDatabaseRouteDeps {
    requireSuperAdmin?: RequestHandler;
    status?: () => Promise<AppDataStatus>;
}

export function makeAppDataDatabaseRouter(deps: AppDataDatabaseRouteDeps = {}): Router {
    const router = express.Router();
    // Named as the gate itself, so the access sweep (auth/accessRegistry.sweep.test.js) reads it on the route.
    const requireSuperAdmin: RequestHandler = deps.requireSuperAdmin || (nodeRequire('../../auth/permissions') as { requireSuperAdmin: RequestHandler }).requireSuperAdmin;
    const status = deps.status || (() => (nodeRequire('../../stores/appDataDbStatus.mts') as typeof import('../../stores/appDataDbStatus.mts')).appDataDatabaseStatus());

    router.get('/', requireSuperAdmin, async (_req, res: Response) => {
        let answer: AppDataStatus;
        try {
            answer = await status();
        } catch {
            throw unavailable('app_data_status_unavailable', 'Where app data is kept could not be read. Try again in a moment.');
        }
        res.json(answer);
    });
    return router;
}

export const appDataDatabaseRouter = makeAppDataDatabaseRouter();
