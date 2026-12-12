/**
 * The owner's choice per source or table: may the values of its person columns reach the AI
 * model (aiDataPayload.mts)? Off unless the owner turns it on in the Sources tab; every change is
 * in the audit list (studio_wh_ai_values). An entry counts only while the person who made it owns
 * the app, so after a transfer the new owner decides again.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

type Run = (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;

export function makeAiValueStore(run: Run, ready: () => Promise<unknown> = async () => {}) {
    /** The ids (sources, tables) of the app whose person values `ownerId` let through. */
    async function optedInIds(appId: string, ownerId: string): Promise<ReadonlySet<string>> {
        await ready();
        const { rows } = await run('SELECT object_id FROM studio_app_wh_ai_values WHERE app_id = $1 AND enabled_by = $2', [appId, ownerId]);
        return new Set(rows.map((r) => String(r.object_id)));
    }

    /** Turn the values of one source or table on (by `ownerId`) or off. */
    async function setOptIn(appId: string, objectId: string, ownerId: string, enabled: boolean): Promise<void> {
        await ready();
        if (!enabled) {
            await run('DELETE FROM studio_app_wh_ai_values WHERE app_id = $1 AND object_id = $2', [appId, objectId]);
            return;
        }
        await run(
            `INSERT INTO studio_app_wh_ai_values (app_id, object_id, enabled_by) VALUES ($1, $2, $3)
             ON CONFLICT (app_id, object_id) DO UPDATE SET enabled_by = EXCLUDED.enabled_by, enabled_at = NOW()`,
            [appId, objectId, ownerId],
        );
    }

    return { optedInIds, setOptIn };
}

export type AiValueStore = ReturnType<typeof makeAiValueStore>;

let real: AiValueStore | null = null;

export function aiValueStore(): AiValueStore {
    real ??= makeAiValueStore(
        (sql, params) => (nodeRequire('../../db') as { run: Run }).run(sql, params),
        () => (nodeRequire('../../stores/studioAppData/schema') as { initDB: () => Promise<unknown> }).initDB(),
    );
    return real;
}
