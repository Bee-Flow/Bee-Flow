import { initialWizard, type WizardState } from './sourceWizardModel';

type Db = WizardState['database'];
export type PendingTable = WizardState['pendingTables'][number];

export const sameTable = (a: PendingTable, b: PendingTable) => a.schema === b.schema && a.relation === b.relation;
export const qualifiedName = ({ schema, relation }: PendingTable) => schema && schema !== 'public' && relation ? schema + '.' + relation : relation;

/** Do not reuse a key, reconciliation setting or schedule across relations. */
export function updateDatabase(state: WizardState, patch: Partial<Db>): WizardState {
    const old = state.database;
    const db = { ...old, ...patch };
    const moved = db.engine !== old.engine || db.connection !== old.connection || db.server !== old.server;
    if (!moved && sameTable(old, db)) return { ...state, database: db };
    const clean = initialWizard();
    const customName = state.name && state.name !== qualifiedName(old);
    return {
        ...state, name: customName ? state.name : qualifiedName(db),
        database: { ...db, columns: [] },
        pendingTables: moved ? [] : state.pendingTables.filter((r) => !sameTable(r, db)),
        key: [], cursor: '', skipped: [], tableKey: '', fields: [],
        strategy: clean.strategy, reconcile: false, everyMinutes: '', freshnessMinutes: '',
    };
}

/** A save only advances the local selection. No read is requested before Next. */
export function advanceDatabase(state: WizardState): WizardState | null {
    if (state.kind !== 'database' || !state.pendingTables.length) return null;
    const [next, ...pendingTables] = state.pendingTables;
    const { engine, connection, server } = state.database;
    const clean = initialWizard();
    return {
        ...clean, kind: 'database', name: qualifiedName(next), pendingTables,
        database: { ...clean.database, engine, connection, server, ...next },
    };
}
