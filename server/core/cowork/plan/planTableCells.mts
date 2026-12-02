/**
 * The rows a try-out did not write, held against the tables they would have gone to: a column the table needs and the
 * row leaves empty makes the real run fail, so it makes the try-out fail (./planTryFacts.mts `cells_missing`). A test
 * mode writes nothing, so the database never says this itself.
 *
 * Only steps that add a row ("add", "add or update") in one of the owner's tables. A column with a default, a computed
 * or a numbered one, and one that reads what the try-out made up itself (a step that was held back), say nothing. What
 * is kept is the table's and the columns' own names, never a value.
 */

import { createRequire } from 'node:module';
import type { Definition, ToolLookups } from './planTypes.mts';
import type { RecordedStep } from '../replay/recordingOf.mts';
import { synthesised, type TryFact } from './planTryFacts.mts';
import { planViewOf } from './planView.mts';
import { refsOfValue, stepsOf } from './planWalk.mts';

const nodeRequire = createRequire(import.meta.url);
const { fallback } = nodeRequire('../../../utils/bestEffort.js') as { fallback: <T>(label: string, err: unknown, value: T) => T };

export interface TableColumn { key: string; name?: string | null; type?: string | null; required?: boolean; default?: unknown }
export interface TableShape { name: string; fields: TableColumn[] }
export interface Owner { userId: string; organizationId?: string | null }
/** The shape of a table the owner's runs write to; null when it is not there. */
export type TableOf = (datatableId: string, owner: Owner) => Promise<TableShape | null>;

const ADDS: ReadonlySet<string> = new Set(['add_row', 'save_row']);
const FILLED_BY_ITSELF: ReadonlySet<string> = new Set(['computed', 'autonumber', 'relation']);

const mustBeFilled = (f: TableColumn): boolean => f.required === true && (f.default === undefined || f.default === null) && !FILLED_BY_ITSELF.has(f.type ?? '');
const record = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);

/** The rows a held step would have added: its own, or one per item it works through. */
function rowsOf(output: unknown): Array<Record<string, unknown>> {
    const out = record(output);
    if (!out) return [];
    const list = Array.isArray(out.results) ? out.results : [out];
    return list.map((r) => record(record(r)?.row) ?? record(record(record(r)?.output)?.row)).filter((r): r is Record<string, unknown> => r !== null);
}

/** The columns the table needs and this step leaves empty, by what a person calls them. */
function missingOf(step: Record<string, unknown>, table: TableShape, rows: Array<Record<string, unknown>>, madeUp: ReadonlySet<string>): string[] {
    const values = record(step.values) ?? {};
    const empty = ({ key: column }: TableColumn): boolean => {
        if (!(column in values)) return true;
        const refs = refsOfValue(values[column]);
        if ([...refs.steps].some((id) => madeUp.has(id))) return false;
        return rows.some((r) => r[column] === null || r[column] === undefined);
    };
    return table.fields.filter((f) => mustBeFilled(f) && empty(f)).map(({ name, key: column }) => name?.trim() || column);
}

async function tableOfOwner(datatableId: string, owner: Owner): Promise<TableShape | null> {
    const store = nodeRequire('../../../stores/datatableStore') as {
        orgScope: (id: string) => unknown; userScope: (id: string) => unknown;
        getDatatable: (id: string, scope: unknown) => Promise<{ id: string; name?: string | null } | null>;
        getTableMeta: (scope: unknown, id: string) => Promise<{ fields?: TableColumn[] } | null>;
    };
    for (const scope of [...(owner.organizationId ? [store.orgScope(owner.organizationId)] : []), store.userScope(owner.userId)]) {
        const table = await store.getDatatable(datatableId, scope);
        if (table) return { name: table.name ?? '', fields: (await store.getTableMeta(scope, table.id))?.fields ?? [] };
    }
    return null;
}

export type CellsOf = (definition: Definition, steps: ReadonlyMap<string, RecordedStep>, owner: Owner, lookups: ToolLookups, tableOf?: TableOf) => Promise<TryFact[]>;

/** The facts of the rows a try-out held back. A table that cannot be read says nothing. */
export const cellFactsOf: CellsOf = async (definition, steps, owner, lookups, tableOf = tableOfOwner) => {
    const titles = new Map(planViewOf(definition, lookups).steps.map((s) => [s.id, s.title]));
    const madeUp = new Set([...steps].filter(([, s]) => synthesised(s)).map(([id]) => id));
    const out: TryFact[] = [];
    for (const { id, type, step } of stepsOf(definition)) {
        const recorded = steps.get(id);
        if (type !== 'datatable' || !ADDS.has(String(step.op)) || recorded?.status !== 'success' || typeof step.datatableId !== 'string') continue;
        const table = await tableOf(step.datatableId, owner).catch((e: unknown) => fallback('core/cowork/plan/planTableCells', e, null));
        const fields = table ? missingOf(step, table, rowsOf(recorded.output), madeUp) : [];
        if (table && fields.length > 0) out.push({ kind: 'cells_missing', stepId: id, step: titles.get(id) ?? id, table: table.name, fields });
    }
    return out;
};
