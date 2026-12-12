/**
 * Tell the triggers of an app that a table has new data: the `dataReady` triggers (triggers/kinds/
 * dataReady.mts) that name the table start their action, as the owner. Called after a load run that
 * changed rows (nearLive.mts); the part that refreshes model tables calls `announceDataReady` after a
 * refresh that changed rows too.
 *
 * It goes through `fireTrigger`, so what every trigger run has applies: the owner's account and
 * capability are asked fresh, the operator's limits, one run at a time per trigger. A trigger whose
 * run is still going misses this announcement (the next change fires it again): there is no backlog.
 */

import { createRequire } from 'node:module';
import type { FireDeps } from '../triggers/triggerFire.mts';
import type { TriggerRow, TriggerStore } from '../../stores/studioAppData/triggers.mts';
import { currentTwinRun, noteWouldFire, type TwinRun } from '../triggers/wouldFire.mts';

const nodeRequire = createRequire(import.meta.url);

export const DATA_READY_KIND = 'dataReady';

export type DataReadyDeps = {
    triggers: () => Pick<TriggerStore, 'listForApp'>;
    fire: () => FireDeps;
    fireTrigger: (row: TriggerRow, deps: FireDeps, scope: Record<string, unknown>) => Promise<string>;
    now: () => number;
};

export function defaultDataReadyDeps(): DataReadyDeps {
    const fire = () => nodeRequire('../triggers/triggerFire.mts') as typeof import('../triggers/triggerFire.mts');
    return {
        triggers: () => (nodeRequire('../../stores/studioAppData/triggers.mts') as { triggerStore: () => TriggerStore }).triggerStore(),
        fire: () => fire().defaultFireDeps(),
        fireTrigger: (row, deps, scope) => fire().fireTrigger(row, deps, scope as never),
        now: () => Date.now(),
    };
}

/**
 * In a test: the `dataReady` triggers of the draft that name the table count as fired (they are
 * `capture` in triggerKinds.mts) and nothing starts. The app's test twin calls it when a test says
 * that data arrived in a table; `announceDataReady` does it itself while a twin run is current (the
 * escape matrix, appStudio/appTests/escapeMatrix.pg.test.js, holds a dataReady trigger that mails).
 */
export function captureDataReady(run: TwinRun, draftTriggers: ReadonlyArray<Record<string, unknown>>, tableId: string): number {
    let counted = 0;
    for (const t of draftTriggers) {
        if (t.kind !== DATA_READY_KIND || t.tableId !== tableId || t.enabled === false) continue;
        noteWouldFire(run, { triggerId: String(t.id), tableId, event: 'dataReady', rowId: '' });
        counted++;
    }
    return counted;
}

/** Start the armed `dataReady` triggers of the app that name `tableId`; answers how many started. */
export async function announceDataReady(e: { appId: string; tableId: string; changed: number }, deps: DataReadyDeps = defaultDataReadyDeps()): Promise<number> {
    if (!(e.changed > 0)) return 0;
    // A test run never starts anything: the twin counts what would start (captureDataReady).
    if (currentTwinRun()) return 0;
    const rows = (await deps.triggers().listForApp(e.appId)).filter((r) => r.kind === DATA_READY_KIND && r.state === 'armed' && r.config?.tableId === e.tableId);
    if (!rows.length) return 0;
    const { triggerScope } = nodeRequire('../triggers/triggerScope.mts') as typeof import('../triggers/triggerScope.mts');
    const scope = triggerScope(DATA_READY_KIND, { tableId: e.tableId, rows: e.changed, at: new Date(deps.now()).toISOString() });
    let started = 0;
    const fire = deps.fire();
    for (const row of rows) if ((await deps.fireTrigger(row, fire, scope)) === 'fired') started++;
    return started;
}
