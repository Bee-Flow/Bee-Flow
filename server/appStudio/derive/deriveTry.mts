/**
 * Trying derive rules that are not saved yet: the rules run on a few rows (rows the caller gives,
 * or the first stored ones) and every row comes back as what went in, what the rules made of it
 * and why a rule could not fill its field. NOTHING IS WRITTEN: no row, and no linked row (a link
 * that would make one shows as PENDING_LINK, deriveLinks.mts).
 *
 * The rules are checked the way a save checks them (deriveValidate.mts) before anything runs, and
 * refused as one 422 whose sentences name the rule and the field, never a value of a row.
 *
 * DESTINATION. Rules for a details table (`destination: { kind: 'details', table, link }`,
 * deriveDetails.mts) are tried on the table's rows with the details table's fields as their
 * targets; the fields a designer has not saved yet (`fields`) count as fields of that table.
 *
 * DRY RUN OF A DESIGN (dryRunRules). The split wizard's last step asks how many stored rows its
 * rules would fill before anything is saved: the backfill's dry run over the stored rows, with
 * the unsaved rules and the draft fields they fill (counted as empty, as no column holds them yet).
 */

import { createRequire } from 'node:module';
import { deriveRuleErrors } from './deriveValidate.mts';
import { openDerive } from './deriveSession.mts';
import { readPage, storedFields } from './deriveRows.mts';
import { INTERACTIVE_SLOT_WAIT_MS, dryRunBackfill, tableWithRules, type BackfillDeps, type DryRun } from './deriveBackfill.mts';
import { detailsSetErrors, detailsTargetOf, isDetailsLink, workTableOf, writableFields } from './deriveDetails.mts';
import { deriveTargets, type DeriveRule, type DeriveTable, type DetailsDestination, type Obj } from './deriveShape.mts';

const nodeRequire = createRequire(import.meta.url);
const { HttpError } = nodeRequire('../../core/http/errors') as { HttpError: new (status: number, code: string, message: string, details?: unknown) => Error };

type App = { id: string; userId: string; organizationId?: string | null };
type Model = { tables?: unknown[]; connectors?: unknown };
type Ctx = { app: App; model: Model; table: DeriveTable };

/** Rows one try-out runs, at most. */
export const MAX_TRY_ROWS = 200;
export const DEFAULT_TRY_SAMPLE = 20;
const SHOWN_ERRORS = 5;

export type Tried = {
    rows: Array<{ input: Obj; output: Obj; errors: string[] }>;
    /** Per target field: the share of the rows that got a value, 0 to 1. */
    fill: Record<string, number>;
};

/** What a save would say about these rules on this table (for a details table with `destination`), as sentences ([] when they are fine). */
export function rulesErrors(ctx: Pick<Ctx, 'model' | 'table'>, rules: unknown, destination?: DetailsDestination | null): string[] {
    const tables = ((ctx.model.tables || []) as DeriveTable[]).filter((t) => t && typeof t.id === 'string');
    const context = { tablesById: new Map(tables.map((t) => [t.id, t])), connectors: ctx.model.connectors };
    if (destination) return detailsSetErrors(tableWithRules(ctx.table, rules as DeriveRule[], destination), 'table', ctx.model, context);
    const candidate = { ...ctx.table, derive: rules } as DeriveTable;
    return deriveRuleErrors(candidate, 'table', context);
}

/** Refuse rules a save would refuse. */
export function assertRules(ctx: Pick<Ctx, 'model' | 'table'>, rules: unknown): asserts rules is DeriveRule[] {
    const errors = rulesErrors(ctx, rules);
    if (!errors.length) return;
    const shown = errors.slice(0, SHOWN_ERRORS).join(' ');
    throw new HttpError(422, 'invalid_rules', `These rules cannot run. ${shown}${errors.length > SHOWN_ERRORS ? ` (and ${errors.length - SHOWN_ERRORS} more)` : ''}`, { errors: errors.slice(0, 50) });
}

/** The share of `rows` that has a value for each of `targets`. */
export function fillOf(rows: Obj[], targets: string[]): Record<string, number> {
    const fill: Record<string, number> = {};
    for (const t of targets) {
        const filled = rows.filter((row) => row[t] !== null && row[t] !== undefined && row[t] !== '').length;
        fill[t] = rows.length ? Math.round((filled / rows.length) * 1000) / 1000 : 0;
    }
    return fill;
}

const pick = (row: Obj, keys: string[]): Obj => Object.fromEntries(keys.map((k) => [k, row[k] ?? null]));

/** A field the caller is still designing (not saved yet): a try-out may fill it, nothing is stored. */
export type DraftField = { key: string; type: string; name?: string };

/**
 * The table with the caller's draft fields added, so a rule may target a field that the
 * designer made a moment ago. Only plain fields: a relation needs a table that exists, and a
 * key the table already has keeps its saved definition.
 */
export function withDraftFields(table: DeriveTable, fields: DraftField[] | undefined): DeriveTable {
    if (!fields || !fields.length) return table;
    const have = new Set((table.fields || []).map((field) => field.key));
    const extra = fields
        .filter((field) => field && typeof field.key === 'string' && !have.has(field.key) && field.type !== 'relation' && field.type !== 'computed')
        .map((field) => ({ key: field.key, name: field.name || field.key, type: field.type }));
    return extra.length ? { ...table, fields: [...(table.fields || []), ...extra] } : table;
}

export type TryDestination = { kind: 'fields' } | { kind: 'details'; table: string; link: string };
export type TryInput = { rules: unknown; rows?: Obj[]; sample?: number; fields?: DraftField[]; destination?: TryDestination };

/** The table the rules are checked and run against: the table itself, or with its details table's fields (see DESTINATION). */
function designedTable(ctx: Ctx, input: TryInput): { table: DeriveTable; detailsKeys: Set<string> | null } {
    const d = input.destination;
    if (!d || d.kind !== 'details') return { table: withDraftFields(ctx.table, input.fields), detailsKeys: null };
    const target = detailsTargetOf(ctx.model, d);
    if (!target || target.table.id === ctx.table.id || !isDetailsLink(target.link, ctx.table)) {
        throw new HttpError(422, 'invalid_destination', 'destination names no details table of this table: a table of this app with a unique single relation field to it.');
    }
    const keys = new Set([...writableFields(target).map((f) => f.key), ...(input.fields || []).map((f) => f.key)]);
    return { table: withDraftFields(workTableOf(ctx.table, target), input.fields), detailsKeys: keys };
}

/** Rules for a details table fill its fields only. */
function assertDetailsTargets(rules: DeriveRule[], keys: Set<string> | null): void {
    const outside = keys ? deriveTargets(rules).filter((k) => !keys.has(k)) : [];
    if (outside.length) throw new HttpError(422, 'invalid_rules', `These rules cannot run. Rules for a details table fill its fields; ${outside.map((k) => `"${k}"`).join(', ')} is not one.`);
}

/** No rules: the stored rows themselves (every stored field), for the values a designer starts from. */
async function storedSample(ctx: Ctx, limit: number, deps: BackfillDeps): Promise<Tried> {
    const keys = (ctx.table.fields || []).map((field) => field.key);
    const rows = await readPage(ctx.app, ctx.table, storedFields(ctx.table, keys), { after: null, limit }, deps);
    return { rows: rows.map((row) => ({ input: row, output: {}, errors: [] })), fill: {} };
}

/** Run unsaved `rules` on the given rows, or on the first `sample` stored rows; no rules gives the stored rows. */
export async function tryRules(ctx: Ctx, input: TryInput, deps: BackfillDeps = {}): Promise<Tried> {
    const limit = Math.min(MAX_TRY_ROWS, Math.max(1, Math.floor(input.sample ?? DEFAULT_TRY_SAMPLE)));
    if (Array.isArray(input.rules) && input.rules.length === 0 && !(input.rows && input.rows.length)) return storedSample(ctx, limit, deps);
    const shaped = designedTable(ctx, input);
    const designed = { ...ctx, table: shaped.table };
    assertRules(designed, input.rules);
    assertDetailsTargets(input.rules, shaped.detailsKeys);
    const session = openDerive(designed, { rules: input.rules, dryRun: true, codeSlotWaitMs: INTERACTIVE_SLOT_WAIT_MS, deps: deps.session });
    try {
        const rows = input.rows && input.rows.length
            ? input.rows.slice(0, MAX_TRY_ROWS)
            : await readPage(ctx.app, ctx.table, storedFields(ctx.table, session.sources), { after: null, limit }, deps);
        if (!session.active || !rows.length) return { rows: rows.map((row) => ({ input: row, output: {}, errors: [] })), fill: fillOf([], session.targets) };
        const out = await session.apply(rows, { explain: true });
        const outputs = out.rows.map((row) => pick(row, session.targets));
        return {
            rows: rows.map((row, i) => ({ input: row, output: outputs[i], errors: out.rowErrors?.[i] || [] })),
            fill: fillOf(outputs, session.targets),
        };
    } finally {
        session.close();
    }
}

/**
 * What unsaved `rules` for fields of the row would change over the stored rows (the backfill's dry
 * run), with `fields` the draft fields they may fill. Checked as a save checks them first; nothing
 * is written.
 */
export async function dryRunRules(ctx: Ctx, input: { rules: unknown; fields?: DraftField[]; sample?: number }, deps: BackfillDeps = {}): Promise<DryRun> {
    const designed = { ...ctx, table: withDraftFields(ctx.table, input.fields) };
    if (Array.isArray(input.rules) && input.rules.length) assertRules(designed, input.rules);
    return dryRunBackfill(designed, { rules: input.rules as DeriveRule[], sample: input.sample, stored: ctx.table }, deps);
}
