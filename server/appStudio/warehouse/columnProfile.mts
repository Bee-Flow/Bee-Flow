/**
 * The profile of the columns of a recipe's rows after a step: how many rows hold a value, how many
 * are empty, how many different values there are, the smallest and the largest, and the most
 * frequent ones. The query editor shows it above each column of the preview.
 *
 * It is built here as two statements over the rows of the step (`base`: the recipe's own SQL up to
 * the step, cut at STUDIO_QUERY_PROFILE_ROWS), and read back here. Every name in them is a column
 * the plan of the recipe made, quoted, and the aliases are numbered: nothing a person typed is
 * ever part of the text.
 *
 * WHO SEES WHAT. The profile of a personal column (a person column, or any column whose lineage
 * reads one) shows its values to the owner in the editor, because the owner may read the rows. It
 * never goes to the AI model: `profileForAi` keeps the counts and takes away the smallest and the
 * largest value and the most frequent ones. The values of the other text columns (text, rich text,
 * a choice, a value of no fixed type) are text from the rows like any cell, so `profileForModel`
 * sends them through the one door to the model (aiDataPayload.mts) with the Privacy Shield, as the
 * rows themselves go; numbers and dates go as they are. Anything the assistant can read of a profile
 * goes through `profileForModel`.
 */

import { createRequire } from 'node:module';

import type { Column } from '../../core/dataEngine/queryCompilerRecipe.mts';
import { aiDataPayload, type PayloadDeps, type PayloadInput } from './aiDataPayload.mts';
import type { PersonalKinds } from './personalKeys.mts';

const nodeRequire = createRequire(import.meta.url);
const { envInt } = nodeRequire('../../utils/envNumber.mts') as { envInt: (name: string, dflt: number, o?: { min?: number }) => number };

type Obj = Record<string, unknown>;

/** Rows a profile reads at most (STUDIO_QUERY_PROFILE_ROWS, default 100000; 0: every row). */
export function profileRows(): number {
    return envInt('STUDIO_QUERY_PROFILE_ROWS', 100_000, { min: 0 });
}

/** Columns a profile covers at most (STUDIO_QUERY_PROFILE_COLUMNS, default 100; 0: every column). */
export function profileColumns(): number {
    return envInt('STUDIO_QUERY_PROFILE_COLUMNS', 100, { min: 0 });
}

/** Most frequent values kept per column. */
const TOP_VALUES = 5;
/** A value of a profile is cut at this many characters. */
const VALUE_LENGTH = 200;

export type TopValue = { value: string; count: number };
export type ColumnProfile = {
    key: string;
    type: string;
    /** Rows read: the same for every column. */
    rows: number;
    filled: number;
    /** Text columns: filled rows that hold no text at all. */
    empty: number | null;
    distinct: number;
    min: string | null;
    max: string | null;
    top: TopValue[];
    /** The kind of person data the column holds or carries (name, email, subject, …), or null. */
    personal: string | null;
    /** Set on a personal column of a profile made for the AI: its values are not in it. */
    withheld?: true;
};

export type ProfileResult = {
    columns: ColumnProfile[];
    /** Rows read, at most `cap`. */
    rows: number;
    /** True when the step has more rows than were read: the profile covers the first `rows` only, and says so. */
    truncated: boolean;
    cap: number;
    /** Columns past STUDIO_QUERY_PROFILE_COLUMNS are left out; how many. */
    leftOut: number;
};

const q = (name: string): string => `"${name.replace(/"/g, '""')}"`;
const TEXTUAL = new Set(['text', 'richtext', 'select']);
const ORDERED = new Set(['number', 'date', 'datetime', 'text', 'richtext', 'select']);
const NO_COUNTING = new Set(['json', 'multiselect']);

const textOf = (c: Column): string => `CAST(${q(c.key)} AS text)`;
/** What "different" compares: the column, or its text for a type Postgres cannot compare. */
const distinctOf = (c: Column): string => (NO_COUNTING.has(c.type) ? textOf(c) : q(c.key));

export type ProfileSql = { sql: string; params: unknown[] };
export type ProfileStatements = { counts: ProfileSql; top: ProfileSql; columns: Column[]; leftOut: number };

/**
 * The two statements of a profile over `base` (the SQL of the rows up to a step, cut one row past
 * `rows`, which tells a prefix from the whole).
 */
export function profileStatements(base: ProfileSql, columns: readonly Column[], limits: { rows: number; columns: number } = { rows: profileRows(), columns: profileColumns() }): ProfileStatements {
    const chosen = limits.columns > 0 ? columns.slice(0, limits.columns) : [...columns];
    const cut = `cut AS (SELECT * FROM base${limits.rows > 0 ? ` LIMIT ${Math.trunc(limits.rows)}` : ''})`;
    const head = `WITH base AS MATERIALIZED (${base.sql}), ${cut}`;
    const aggregates = chosen.flatMap((c, i) => [
        `COUNT(${q(c.key)}) AS f${i}`,
        `COUNT(DISTINCT ${distinctOf(c)}) AS d${i}`,
        ...(TEXTUAL.has(c.type) ? [`COUNT(*) FILTER (WHERE ${textOf(c)} = '') AS e${i}`] : []),
        ...(ORDERED.has(c.type) ? [`CAST(MIN(${q(c.key)}) AS text) AS mn${i}`, `CAST(MAX(${q(c.key)}) AS text) AS mx${i}`] : []),
    ]);
    const counts = `${head} SELECT (SELECT COUNT(*) FROM base) AS total, COUNT(*) AS n${aggregates.length ? `, ${aggregates.join(', ')}` : ''} FROM cut`;
    const tops = chosen.map((c, i) => (NO_COUNTING.has(c.type) ? null : { i, c })).filter((x): x is { i: number; c: Column } => x !== null);
    const topCtes = tops.map(({ i, c }) => `t${i} AS (SELECT LEFT(${textOf(c)}, ${VALUE_LENGTH}) AS v, COUNT(*) AS n FROM cut WHERE ${q(c.key)} IS NOT NULL GROUP BY 1 ORDER BY n DESC, v LIMIT ${TOP_VALUES})`);
    const topSql = tops.length
        ? `${head}, ${topCtes.join(', ')} ${tops.map(({ i }) => `SELECT ${i} AS i, v, n FROM t${i}`).join(' UNION ALL ')}`
        : `${head} SELECT 0 AS i, CAST(NULL AS text) AS v, 0 AS n WHERE FALSE`;
    return {
        counts: { sql: counts, params: [...base.params] },
        top: { sql: topSql, params: [...base.params] },
        columns: chosen,
        leftOut: columns.length - chosen.length,
    };
}

const count = (v: unknown): number => {
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
};
const textOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v).slice(0, VALUE_LENGTH));

/** The profile from the rows the two statements answered. */
export function readProfile(statements: ProfileStatements, answer: { counts: Obj[]; top: Obj[] }, personal: PersonalKinds, cap: number): ProfileResult {
    const row = answer.counts[0] ?? {};
    const rows = count(row.n);
    const topOf = new Map<number, TopValue[]>();
    for (const t of answer.top) {
        const i = count(t.i);
        topOf.set(i, [...(topOf.get(i) ?? []), { value: String(t.v ?? ''), count: count(t.n) }]);
    }
    const columns = statements.columns.map((c, i): ColumnProfile => ({
        key: c.key, type: c.type, rows,
        filled: count(row[`f${i}`]), empty: Object.hasOwn(row, `e${i}`) ? count(row[`e${i}`]) : null,
        distinct: count(row[`d${i}`]),
        min: textOrNull(row[`mn${i}`]), max: textOrNull(row[`mx${i}`]),
        top: topOf.get(i) ?? [],
        personal: Object.hasOwn(personal, c.key) ? personal[c.key] : null,
    }));
    return { columns, rows, truncated: cap > 0 && count(row.total) > cap, cap, leftOut: statements.leftOut };
}

/**
 * The profile as the AI model may read it: a personal column keeps its counts (how many rows, how
 * many filled, empty, how many different values) and loses its smallest and largest value and its
 * most frequent values. Every route or tool that hands a profile to the assistant goes through here.
 */
export function profileForAi(profile: ProfileResult): ProfileResult {
    return {
        ...profile,
        columns: profile.columns.map((c) => (c.personal === null ? c : { ...c, min: null, max: null, top: [], withheld: true as const })),
    };
}

/** The types whose smallest, largest and most frequent values are text from the rows. */
const SHIELDED = new Set(['text', 'richtext', 'select', 'any']);

type ShieldInput = Omit<PayloadInput, 'rows' | 'personal' | 'maxRows' | 'shield' | 'keep'>;

/** The value of a column of the profile at one place: the smallest, the largest, then the most frequent ones. */
const valueAt = (c: ColumnProfile, i: number): string | null => (i === 0 ? c.min : i === 1 ? c.max : c.top[i - 2]?.value ?? null);

/**
 * The profile as it goes to the AI model: profileForAi, and the values of every other text column
 * through aiDataPayload with the Privacy Shield (one row per place, one column per profile column).
 * A value the shield could not check is left out.
 */
export async function profileForModel(profile: ProfileResult, input: ShieldInput, deps?: PayloadDeps): Promise<ProfileResult> {
    const masked = profileForAi(profile);
    const text = masked.columns.filter((c) => c.withheld !== true && SHIELDED.has(c.type));
    if (!text.length) return masked;
    const places = 2 + Math.max(0, ...text.map((c) => c.top.length));
    const rows = Array.from({ length: places }, (_x, i) => Object.fromEntries(text.map((c) => [c.key, valueAt(c, i)])));
    const shielded = (await aiDataPayload({ ...input, rows, personal: {}, maxRows: 0, shield: true }, deps)).rows;
    const at = (key: string, i: number): string | null => {
        const v = shielded[i]?.[key];
        return typeof v === 'string' ? v : null;
    };
    const keys = new Set(text.map((c) => c.key));
    return {
        ...masked,
        columns: masked.columns.map((c) => (!keys.has(c.key) ? c : {
            ...c, min: at(c.key, 0), max: at(c.key, 1),
            top: c.top.flatMap((t, i) => { const value = at(c.key, i + 2); return value === null ? [] : [{ value, count: t.count }]; }),
        })),
    };
}
