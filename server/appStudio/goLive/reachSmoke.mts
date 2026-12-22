/**
 * The reach smoke: per persona of the test data, what its role reaches in the app's test twin,
 * against what the access contract (./accessContract.mts) says that role reaches. Generated from the
 * contract, never written by hand; a person adds probes of their own (appTests/kinds/access.mts).
 *
 * Per persona and table, read as the viewer reads (accessFilter.compileAccessFilter, the row rule
 * and the viewer's attributes included):
 *   none        the persona reads no row
 *   own         it reads only rows it made (created_by), never more than those
 *   rowFilter   it reads no more rows than the table holds
 *   all         it reads every row of the table
 * and per table whose update class is `own`: a row another persona made is a row the persona
 * cannot change (an update by another persona touches 0 rows). A role that reads more rows than
 * the contract says fails the smoke, naming the persona, the table and the counts.
 */

import { createRequire } from 'node:module';
import { buildAccessContract } from './accessContract.mts';
import type { TableClass } from './accessContract.mts';
import { findTable, isObject } from './fixtures.mts';
import type { Obj } from './fixtures.mts';
import { personaUserId } from './personas.mts';
import type { Persona, Viewer } from './personas.mts';
import type { TxRun } from '../warehouse/erase.mts';

const nodeRequire = createRequire(import.meta.url);

export type ReachLine = {
    persona: string; table: string; check: 'read' | 'update_other';
    expected: string; actual: number; total: number; pass: boolean; reason: string;
};

type Access = {
    compileAccessFilter: (t: unknown, role: string, viewer: unknown, action: string) => { where: string; params: unknown[] };
};
const access = (): Access => nodeRequire('../../core/dataEngine/accessFilter.js') as Access;

export type ReachDeps = {
    /** A read on the twin's schema (one transaction). */
    query: <T>(fn: (run: TxRun) => Promise<T>) => Promise<T>;
    viewerOf: (persona: Persona) => Promise<Viewer | null>;
};

const q = (name: string): string => `"${name.replace(/"/g, '""')}"`;

async function countWhere(deps: ReachDeps, tableKey: string, where: string, params: unknown[]): Promise<number> {
    return deps.query(async (run) => Number((await run(`SELECT COUNT(*)::int AS n FROM ${q(tableKey)} ${where ? `WHERE ${where}` : ''}`, params)).rows[0]?.n ?? 0));
}

function readLine(at: { persona: string; table: string }, cls: TableClass, counts: { actual: number; own: number; total: number }): ReachLine {
    const { persona, table } = at;
    const { actual, own, total } = counts;
    const allowed = cls === 'none' ? 0 : cls === 'own' ? own : total;
    const pass = cls === 'all' ? actual === total : actual <= allowed;
    const what = { none: 'no row', own: `only its own rows (${own})`, rowFilter: `at most the ${total} rows of the table`, all: `every row (${total})` }[cls];
    return {
        persona, table, check: 'read', expected: cls, actual, total, pass,
        reason: pass ? '' : `persona "${persona}" reads ${actual} rows of "${table}"; its role may read ${what}.`,
    };
}

/** The read smoke of one persona over the tables of its role in the contract. */
async function readsOf(p: Persona, viewer: Viewer, model: Obj, contract: ReturnType<typeof buildAccessContract>, deps: ReachDeps): Promise<ReachLine[]> {
    const role = typeof viewer.role === 'string' ? viewer.role : '';
    const rights = role ? contract.roles[role]?.tables ?? {} : {};
    const out: ReachLine[] = [];
    for (const [ref, r] of Object.entries(rights)) {
        const table = findTable(model, ref);
        const meta = table ? (model.tables as Obj[]).find((t) => t.id === table.id) : null;
        if (!table || !meta) continue;
        const total = await countWhere(deps, table.key, '', []);
        const own = await countWhere(deps, table.key, '"created_by" = ?', [viewer.id]);
        const f = access().compileAccessFilter(meta, role, viewer, 'read');
        out.push(readLine({ persona: p.key, table: table.name }, r.read, { actual: await countWhere(deps, table.key, f.where, f.params), own, total }));
        if (r.update === 'own') {
            const others = '"created_by" IS NOT NULL AND "created_by" <> ?';
            const u = access().compileAccessFilter(meta, role, viewer, 'update');
            const touched = await countWhere(deps, table.key, `${others} AND (${u.where})`, [viewer.id, ...u.params]);
            out.push({
                persona: p.key, table: table.name, check: 'update_other', expected: 'own', actual: touched, total, pass: touched === 0,
                reason: touched === 0 ? '' : `persona "${p.key}" could change ${touched} rows of "${table.name}" that another persona made; its role may change only its own.`,
            });
        }
    }
    return out;
}

/** The reach smoke of every persona with a role, in the twin as its test data holds it. */
export async function reachSmoke(def: unknown, model: unknown, personas: readonly Persona[], deps: ReachDeps): Promise<ReachLine[]> {
    const m = isObject(model) ? model : {};
    const contract = buildAccessContract(def, model);
    const out: ReachLine[] = [];
    for (const p of personas) {
        const viewer = await deps.viewerOf(p);
        if (!viewer || typeof viewer.role !== 'string' || viewer.role === 'owner') continue;
        out.push(...(await readsOf(p, viewer, m, contract, deps)));
    }
    return out;
}

/** A probe of a person: how many rows a persona reads of a table, where some fields hold values. */
export async function probeCount(p: Persona, viewer: Viewer, model: unknown, probe: { table: string; where?: Obj }, deps: ReachDeps): Promise<number | null> {
    const table = findTable(model, probe.table);
    const meta = table && isObject(model) ? (model.tables as Obj[]).find((t) => t.id === table.id) : null;
    if (!table || !meta || typeof viewer.role !== 'string') return null;
    const f = access().compileAccessFilter(meta, viewer.role, viewer, 'read');
    const fields = Object.entries(probe.where ?? {});
    if (fields.some(([k]) => !table.fields.some((x) => x.key === k))) return null;
    const where = [f.where, ...fields.map(([k, v]) => v === null ? `${q(k)} IS NULL` : `${q(k)} = ?`)].filter(Boolean).map((w) => `(${w})`).join(' AND ');
    return countWhere(deps, table.key, where, [...f.params, ...fields.flatMap(([, v]) => v === null ? [] : [v])]);
}

export { personaUserId };
