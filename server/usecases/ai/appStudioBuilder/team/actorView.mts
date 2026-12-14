/**
 * A team run a BUILDER of the app started reads as that builder, not as the owner of the app.
 *
 * An app may link tables of the organisation (appStudio/linkedTables.js). Who may open such a
 * table is decided per person (a grade on the table), and the owner's grade is not the builder's.
 * So in a builder's run:
 *
 *   attach     the linked tables are described as the builder may see them: one they hold no
 *              grade on reads as a missing link (no kind, no row count), in every agent's draft,
 *              after every call (a tool may have loaded the data model again);
 *   reader     a read of a table's rows (app_query_data) is made with the builder as the viewer,
 *              so the read path's own grade check decides, relations included: the draft of a
 *              builder's run names them (`actorId`), and every read of a turn takes its viewer from
 *              there (appStudio/builderTools/builderTurnRights.mts readerOf), one rule for a
 *              builder's own turn and for each agent of a run;
 *   refusal    the rows of a table the builder holds no grade on are never asked for, and what
 *              puts several tables together under the owner's name (a saved dataset, a measure
 *              query, the data check of the whole app) is not run while the app links such a
 *              table: it is the owner's there.
 *
 * An owner's run needs none of this: it has no view (`GateHost.view` is absent).
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

type Obj = Record<string, unknown>;
type LinkedInfo = Obj & { missing?: boolean; rowCount?: number | null };
/** The linked tables of a model as one person may see them, by the id of the model's table. */
export type DescribeLinked = (model: unknown, userId: string) => Promise<Map<string, LinkedInfo>>;

export interface ActorView {
    attach(draft: Obj): Promise<void>;
    refusal(name: string, args: unknown, draft: Obj): Obj | null;
}

const ROWS_TOOL = 'app_query_data';
/** Reads that put the app's tables together under the owner's name. */
const WHOLE_APP_READS: ReadonlySet<string> = new Set(['app_query_measures', 'app_dry_run']);

const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const isLinked = (t: Obj): boolean => isObj(t.source) && t.source.kind === 'datatable';
const nameOf = (t: Obj): string => text(t.name) || text(t.key);

function defaultDescribe(): DescribeLinked {
    return (nodeRequire('../../../../appStudio/linkedTables') as { describeLinkedTables: DescribeLinked }).describeLinkedTables;
}

/** The tables of the draft's model the person of this run may not open. */
export function hiddenTables(draft: Obj): Obj[] {
    return Array.isArray(draft._hiddenTables) ? draft._hiddenTables.filter(isObj) : [];
}

const refuse = (tables: Obj[], what: string): Obj => ({
    error: `${what} is not shown in your run: this app links ${tables.length === 1 ? 'a table' : 'tables'} you may not open (${tables.map(nameOf).join(', ')}). The owner of the app can read it.`,
    code: 'no_grade',
    _fixHint: 'Build on the fields the data model lists for the table (app_get_data_model); do not ask for its rows again.',
});

export function makeActorView(actorId: string, describe: DescribeLinked = defaultDescribe()): ActorView {
    return {
        async attach(draft) {
            const tables = isObj(draft.dataModel) && Array.isArray(draft.dataModel.tables) ? draft.dataModel.tables.filter(isObj) : [];
            const linked = tables.filter(isLinked);
            if (!linked.length) { draft._hiddenTables = []; return; }
            // A description that cannot be read shows nothing: every linked table is then one the builder may not open.
            const seen = await describe(draft.dataModel, actorId).catch(() => new Map<string, LinkedInfo>());
            const view = new Map<string, LinkedInfo>();
            const counts: Obj = { ...(isObj(draft.rowCounts) ? draft.rowCounts : {}) };
            const hidden: Obj[] = [];
            for (const t of linked) {
                const id = text(t.id);
                const info = seen.get(id);
                if (info && !info.missing) {
                    view.set(id, info);
                    counts[id] = Number.isFinite(info.rowCount) ? info.rowCount : 0;
                    continue;
                }
                const source = t.source as Obj;
                view.set(id, { datatableId: source.datatableId, mode: source.mode ?? 'read', name: nameOf(t), key: t.key, rowCount: null, managedKind: null, lastSyncAt: null, status: null, missing: true });
                delete counts[id];
                hidden.push({ id, key: t.key, name: nameOf(t) });
            }
            draft.linkedTables = view;
            draft.rowCounts = counts;
            draft._hiddenTables = hidden;
        },

        refusal(name, args, draft) {
            const hidden = hiddenTables(draft);
            if (!hidden.length) return null;
            if (WHOLE_APP_READS.has(name)) return refuse(hidden, name === 'app_dry_run' ? 'The data check of the app' : 'A measure query');
            if (name !== ROWS_TOOL) return null;
            const a = isObj(args) ? args : {};
            if (text(a.datasetId)) return refuse(hidden, 'A saved dataset');
            const asked = text(a.tableId) || text(a.table);
            const table = hidden.filter((t) => t.id === asked || t.key === asked);
            return table.length ? refuse(table, `The table "${nameOf(table[0])}"`) : null;
        },
    };
}
