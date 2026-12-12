/**
 * The Studio tables a person holds a grade on, by the rule of Studio > Datatables
 * (routes/datatables/tables.js, auth/datatableAccess.js gradeForPrincipal). A table of the
 * organisation that its maker kept to themselves is not in it, so nothing built on this list (the
 * builder's link tool, the owner's table list validation checks against, the description of a link,
 * the check on a saved link) can name it, count its rows or say it is there.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

/** A row of the datatable store, as far as the grade rule and the callers read it. */
export type DatatableRow = { id: string; name?: string; key?: string; rowCount?: number | null; [column: string]: unknown };
export type DatatableScope = { kind: 'org' | 'user'; id: string };
type Principal = { userId: string | null; orgId: string | null; [field: string]: unknown };

export interface GradeDeps {
    datatableStore?: {
        listDatatablesForScope(scope: DatatableScope): Promise<DatatableRow[] | null | undefined>;
        listGrantsForTables?(ids: string[]): Promise<Map<string, unknown[]>>;
    };
    access?: {
        datatableScopesFor?(principal: Principal): DatatableScope[];
        gradeForPrincipal?(table: DatatableRow, grants: unknown[], principal: Principal): string | null;
    };
}

type Access = Required<NonNullable<GradeDeps['access']>>;

/**
 * Every Studio table `principal` holds a grade on, with the scope it lives in and that grade. A store
 * that cannot be read throws; grants that cannot be read leave only what needs none (the person's
 * own tables, an administrator's).
 */
export async function listGradedDatatables(principal: Principal, deps: GradeDeps = {}): Promise<Array<{ dt: DatatableRow; scope: DatatableScope; grade: string }>> {
    const store = deps.datatableStore ?? (nodeRequire('../stores/datatableStore') as NonNullable<GradeDeps['datatableStore']>);
    const real = nodeRequire('../auth/datatableAccess') as Access;
    const scopesFor = deps.access?.datatableScopesFor ?? real.datatableScopesFor;
    const gradeOf = deps.access?.gradeForPrincipal ?? real.gradeForPrincipal;
    const out: Array<{ dt: DatatableRow; scope: DatatableScope; grade: string }> = [];
    for (const scope of scopesFor(principal)) {
        const tables = ((await store.listDatatablesForScope(scope)) ?? []).filter((dt) => dt && typeof dt.id === 'string');
        let grants: Map<string, unknown[]> | null = null;
        try { grants = store.listGrantsForTables ? await store.listGrantsForTables(tables.map((dt) => dt.id)) : null; } catch { grants = null; }
        for (const dt of tables) {
            const grade = gradeOf(dt, grants?.get(dt.id) ?? [], principal);
            if (grade) out.push({ dt, scope, grade });
        }
    }
    return out;
}
