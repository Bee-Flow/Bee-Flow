/**
 * Who reads a model table: THE ACCESS RULE.
 *
 *   - A model table is read like an app table: under the viewer's app role and the row rules of
 *     that role (core/dataEngine/accessFilter.js), with its column rights; its rows are written by
 *     its refresh alone. The rule is the same on every route: the runtime, the designer, a dataset,
 *     a measure, and the assistant's tools (a builder reads under their OWN role there,
 *     appStudio/dataReadRunner.js roleFor).
 *   - It reads raw tables, which hold what a source delivered and have no rules per viewer, so it
 *     STARTS WITH THE OWNER: `access { default: "role", roles: {}, rowFilters: {} }`. A new model
 *     table gets that access on every save, whatever it came with (an import, a template, a Solution,
 *     the assistant): `lockNewModelAccess`. Its rows carry no creator, so "own rows" opens nothing.
 *   - The owner gives roles access on the model table itself, in its panel, after a confirmation:
 *     `setModelAccess` (roles that read it, a row rule per role, fields hidden from roles), written
 *     to the audit list. A save that changes the access of an existing model table any other way is
 *     refused (`modelAccessRefusal`, asked by the save gate), so neither a builder, nor the assistant,
 *     nor a data model import widens it.
 *   - Public visitors never read a model table (the validator refuses the role).
 *
 *   - A model table built from app tables (the app's own, with their roles and row rules) gives a
 *     role no more than those tables do: every role the owner names is proven first
 *     (modelRuleProof.mts roleProof). A role that cannot be proven is refused with the reason; a role
 *     that reads only its own rows there reads only its own rows here; a role with a row rule there
 *     keeps that rule here.
 */

import { createRequire } from 'node:module';

import { isModelTable } from '../../core/dataEngine/dataModel/warehouseWords.mts';
import { auditWarehouse } from './audit.mts';
import { roleProof, type RoleProof } from './modelRuleProof.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors') as { HttpError: new (status: number, code: string, message: string, details?: unknown) => Error };

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);
const tablesOf = (m: unknown): Obj[] => (isObject(m) && Array.isArray(m.tables) ? m.tables.filter(isObject) : []);
const stable = (v: unknown): string => JSON.stringify(v ?? null, (_k, x: unknown) => (isObject(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));

/** The access every model table starts with: only the owner reads it. */
export function lockedModelAccess(): Obj {
    return { default: 'role', roles: {}, rowFilters: {} };
}

/** `next` with every model table that `previous` did not have given the starting access. */
export function lockNewModelAccess<T>(previous: unknown, next: T): T {
    const had = new Set(tablesOf(previous).filter(isModelTable).map((t) => t.id));
    if (!isObject(next) || !Array.isArray(next.tables)) return next;
    let changed = false;
    const tables = next.tables.map((t: unknown) => {
        if (!isObject(t) || !isModelTable(t) || had.has(t.id) || stable(t.access) === stable(lockedModelAccess())) return t;
        changed = true;
        return { ...t, access: lockedModelAccess() };
    });
    return changed ? { ...next, tables } as T : next;
}

/** The column rights of a table's fields, by key. */
function fieldAccessOf(t: Obj): Map<string, string> {
    return new Map((Array.isArray(t.fields) ? t.fields.filter(isObject) : []).map((f) => [String(f.key), stable(f.access ?? null)]));
}

/**
 * True when what decides who reads the table changed: its access block, the column rights of a
 * field it keeps, or a field that comes in with rights of its own (a new field without them
 * follows the table, and a field that goes takes its rights along).
 */
function accessChanged(b: Obj, a: Obj): boolean {
    if (stable(b.access) !== stable(a.access)) return true;
    const before = fieldAccessOf(b);
    for (const [key, access] of fieldAccessOf(a)) {
        if (before.has(key) ? before.get(key) !== access : access !== 'null') return true;
    }
    return false;
}

/** The existing model tables whose access a save changes. */
export function modelAccessChanges(previous: unknown, next: unknown): Obj[] {
    const before = new Map(tablesOf(previous).filter(isModelTable).map((t) => [t.id, t]));
    return tablesOf(next).filter((t) => isModelTable(t) && before.has(t.id) && accessChanged(before.get(t.id) as Obj, t));
}

/** The refusal of a save that changes a model table's access outside its panel (`confirmed`: the one table the panel changes). */
export function modelAccessRefusal(previous: unknown, next: unknown, confirmed: string | null): { status: number; code: string; message: string } | null {
    const changed = modelAccessChanges(previous, next).filter((t) => t.id !== confirmed);
    if (!changed.length) return null;
    return {
        status: 409, code: 'model_access_confirm',
        message: `Who reads the model table "${String(changed[0].name || changed[0].key)}" is changed in its panel (Data, Models), where the owner confirms it.`,
    };
}

// ── The owner's change in the panel ──────────────────────────────────────────

export type ModelAccessInput = {
    /** The app roles that read every row (or the rows their row rule gives). */
    roles: string[];
    /** A row rule per role (the formula language of row rules); a role without one reads every row. */
    rowFilters?: Record<string, string>;
    /** Fields hidden from roles: field key → the roles that still read it (empty: the owner only). */
    fieldRead?: Record<string, string[] | null>;
    /** The owner's acknowledgements of what the check of the live app asked about this change (a published app). */
    goLiveAcks?: string[];
};

export interface AccessDeps {
    getModel(app: AccessApp): Promise<Obj | null>;
    /**
     * Save the data model with the access of `tableId` confirmed by the owner (`userId`), with the
     * acknowledgements the check of the live app asked for. That check refuses as every model save
     * does (409 golive.needs_ack with what to acknowledge in `details`), and the panel asks again.
     */
    saveModel(app: AccessApp, model: Obj, tableId: string, answers: { acks: string[]; userId: string }): Promise<{ ok: boolean; errors?: string[]; status?: number; code?: string; message?: string }>;
    audit: typeof auditWarehouse;
}

export type AccessApp = { id: string; userId: string; organizationId?: string | null };

function realDeps(): AccessDeps {
    const store = () => nodeRequire('../../stores/studioAppDataStore') as {
        getDataModel: (a: string, o: string) => Promise<{ model?: Obj } | null>;
        saveDataModel: (a: string, o: string, m: Obj, opts: Obj) => Promise<{ ok: boolean; errors?: string[] }>;
    };
    return {
        getModel: async (app) => (await store().getDataModel(app.id, app.userId))?.model ?? null,
        saveModel: (app, model, tableId, answers) => store().saveDataModel(app.id, app.userId, model, {
            modelAccess: tableId, goLive: { acks: answers.acks, reasons: [], actorId: answers.userId },
        }),
        audit: auditWarehouse,
    };
}

function checkedRoles(model: Obj, input: ModelAccessInput): string[] {
    const known = new Set((Array.isArray(model.roles) ? model.roles.filter(isObject) : []).map((r) => String(r.key)));
    const roles = [...new Set(Array.isArray(input.roles) ? input.roles : [])];
    const bad = roles.filter((r) => typeof r !== 'string' || !known.has(r) || r === 'public' || r === 'owner');
    if (bad.length) throw new HttpError(400, 'unknown_role', `These are not roles of this app: ${bad.map(String).join(', ')}.`);
    for (const r of Object.keys(input.rowFilters ?? {})) {
        if (!roles.includes(r)) throw new HttpError(400, 'unknown_role', `A row rule names "${r}", which does not read this table.`);
    }
    return roles;
}

/** The proof of every role, or a 400 with the first role that cannot read the model table and why. */
function provenRoles(model: Obj, t: Obj, roles: string[]): Map<string, RoleProof & { ok: true }> {
    const out = new Map<string, RoleProof & { ok: true }>();
    for (const r of roles) {
        const p = roleProof(model, t, r);
        if (!p.ok) throw new HttpError(400, 'role_not_proven', `The role "${r}" cannot read this model table: ${p.reason}`);
        out.set(r, p);
    }
    return out;
}

/** The model table with the access the owner confirmed (each role as its proof allows). */
function withAccess(t: Obj, roles: string[], input: ModelAccessInput, proofs: Map<string, RoleProof & { ok: true }>): Obj {
    const rowFilters: Obj = {};
    for (const [r, f] of Object.entries(input.rowFilters ?? {})) if (typeof f === 'string' && f.trim()) rowFilters[r] = f;
    for (const [r, p] of proofs) if (p.rule !== null) rowFilters[r] = p.rule;
    const fieldRead = input.fieldRead ?? {};
    const fields = (Array.isArray(t.fields) ? t.fields.filter(isObject) : []).map((f) => {
        if (!Object.hasOwn(fieldRead, String(f.key))) return f;
        const read = fieldRead[String(f.key)];
        const { access: _drop, ...rest } = f;
        return read === null ? rest : { ...rest, access: { read: read.filter((r) => roles.includes(r)) } };
    });
    return { ...t, fields, access: { default: 'role', roles: Object.fromEntries(roles.map((r) => [r, { read: proofs.get(r)?.scope ?? 'all' }])), rowFilters } };
}

/** The owner gives roles access to a model table, after the confirmation in its panel; audited. */
export async function setModelAccess(app: AccessApp, tableId: string, input: ModelAccessInput, userId: string, deps: AccessDeps = realDeps()): Promise<{ tableId: string; roles: string[] }> {
    const model = await deps.getModel(app);
    const t = tablesOf(model).find((x) => x.id === tableId && isModelTable(x));
    if (!model || !t) throw new HttpError(404, 'table_not_found', 'This app has no model table with that id.');
    const roles = checkedRoles(model, input);
    const proofs = provenRoles(model, t, roles);
    const next = { ...model, tables: tablesOf(model).map((x) => (x.id === tableId ? withAccess(x, roles, input, proofs) : x)) };
    const saved = await deps.saveModel(app, next, tableId, { acks: input.goLiveAcks ?? [], userId });
    if (!saved.ok) throw new HttpError(saved.status ?? 422, saved.code ?? 'invalid_access', saved.message ?? (saved.errors ?? ['This access is not valid.'])[0]);
    const hidden = Object.entries(input.fieldRead ?? {}).filter(([, v]) => v !== null).map(([k]) => k);
    await deps.audit('studio_wh_model_access', { type: 'studio_app', id: app.id, orgId: app.organizationId ?? null }, userId, {
        tableId, roles, rowRules: Object.keys(input.rowFilters ?? {}).length, fields: hidden,
    });
    return { tableId, roles };
}
