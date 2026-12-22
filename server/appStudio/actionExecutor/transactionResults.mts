/** Build the row events, bookkeeping and output from a compiled transaction. */
import type { Segment } from './recordWriteExec.mts';

export type Obj = Record<string, unknown>;
export type App = { id: string; userId: string; organizationId?: string | null };
export type Table = Obj & { key: string; id?: string };
export type Statement = { sql: string; params: unknown[]; expectChanges?: boolean };
export type Planned = { kind: string; table: Table; statement: Statement | null; result: Obj; expectedUpdatedAt: string | null; resultVar: string | null; bulk?: boolean; note?: string; values?: Obj; position?: number; grouped?: boolean };
export type Records = { bumpVersion(app: App, key: string): Promise<void>; bumpCount(app: App, key: string, delta: number): Promise<void> };

const EVENT_OF: Record<string, 'create' | 'update' | 'delete'> = { create_record: 'create', update_record: 'update', delete_record: 'delete' };

/** The children that run a statement, as segments: a by-id child names its one row (recordCapture.mts), a filter-mode child none. */
export function segmentsOf(ran: Planned[]): Segment[] {
    const segments: Segment[] = [];
    for (const [i, p] of ran.entries()) {
        const statements = [p.statement as Statement];
        const id = p.bulk ? null : p.result.id;
        const previous = segments.at(-1);
        // A loop repeats one fixed template. Capture its rows in one before/after pair.
        if (p.grouped && ran[i - 1]?.position === p.position && previous?.rows && typeof id === 'string') {
            previous.statements.push(...statements);
            previous.rows.ids.push(id);
        } else {
            segments.push(typeof id === 'string' && id ? { statements, rows: { table: p.table, event: EVENT_OF[p.kind], ids: [id] } } : { statements });
        }
    }
    return segments;
}

/** After the commit: one data-version bump per table, row counts by their net change. */
export async function bookkeeping(records: Records, app: App, plan: Planned[]): Promise<void> {
    const delta = new Map<string, number>();
    for (const p of plan) {
        if (!p.statement) continue;
        const removed = p.bulk ? Number(p.result.changed) || 0 : 1;
        const n = p.kind === 'create_record' ? 1 : p.kind === 'delete_record' ? -removed : 0;
        delta.set(p.table.key, (delta.get(p.table.key) ?? 0) + n);
    }
    for (const [key, n] of delta) {
        await records.bumpVersion(app, key);
        if (n) await records.bumpCount(app, key, n);
    }
}

/** Keep one small result per declared child even for groups of hundreds of rows. */
export function savedResult(plan: Planned[], notes: string[], vars: Obj, files?: Obj): Obj {
    const results: Obj[] = Object.values(files ?? {}) as Obj[];
    for (const p of plan) {
        if (!p.grouped || p.position === undefined) results.push(p.result);
        else results[p.position] = { count: Number(results[p.position]?.count ?? 0) + 1 };
    }
    const result: Obj = { results, vars: { ...files, ...vars }, count: results.length };
    if (notes.length) result.notes = notes;
    return notes.length ? { ok: true, notes, result } : { ok: true, result };
}
