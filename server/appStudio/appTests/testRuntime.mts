/** Connect the shared app test runner to the server's stores and its isolated test copy. */
import { createRequire } from 'node:module';
import { defaultReleaseDeps } from '../goLive/release.mts';
import { defaultDeps } from '../mcpRunAction.mts';
import { testRunStore } from '../../stores/studioApp/testRuns.mts';
import type { TestStore } from '../../stores/studioApp/tests.mts';
import type { TestDeps } from './testTypes.mts';

const nodeRequire = createRequire(import.meta.url);

let storeSingleton: TestStore | null = null;

/** STUDIO_APP_TEST_REVISIONS: saves kept per test (default 50, 0 = every one). */
export function testRevisionsMax(): number {
    const { envInt } = nodeRequire('../../utils/envNumber.mts') as typeof import('../../utils/envNumber.mts');
    return envInt('STUDIO_APP_TEST_REVISIONS', 50, { min: 0 });
}

/** The test store on the server's database. */
export function defaultStore(): TestStore {
    if (!storeSingleton) {
        const { makeTestStore } = nodeRequire('../../stores/studioApp/tests.mts') as typeof import('../../stores/studioApp/tests.mts');
        storeSingleton = makeTestStore(
            { query: (sql, params) => nodeRequire('../../db').run(sql, params) },
            { ready: () => nodeRequire('../../stores/studioAppStore').ready, revisionsMax: testRevisionsMax },
        );
    }
    return storeSingleton;
}

export function defaultTestDeps(): TestDeps {
    return {
        run: defaultDeps(),
        release: defaultReleaseDeps(),
        store: defaultStore,
        history: testRunStore,
        twin: (app, def, model) => (nodeRequire('../goLive/twin.mts') as typeof import('../goLive/twin.mts')).openTwin(app, def, model),
        audit: async (event, entry, app, userId) => {
            try {
                await nodeRequire('../../stores/userStore').logAccessAudit(
                    event, 'studio_app', app.id, userId, null, { appName: app.name || null, ...entry }, app.organizationId || null,
                );
            } catch (e) {
                nodeRequire('../../telemetry/log').warn(`[studio-tests] could not record ${event}: ${(e as Error)?.message}`);
            }
        },
    };
}
