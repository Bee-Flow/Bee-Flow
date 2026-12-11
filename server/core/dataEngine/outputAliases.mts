/**
 * The names a read gives the columns it makes up, as the query compiler derives them
 * (queryCompilerAggregateExt.mts groupBy, queryCompilerRelation.mts expand): the output column of
 * a groupBy entry and the key of the record an expand entry lands in. Pure, and below both the
 * checks of a definition (appStudio/validate/) and the walk of its field reads
 * (appStudio/goLive/fieldSlots.mts), so neither imports the other for them.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);
const { EXPAND_DEFAULT_SUFFIX } = nodeRequire('./dataModel/vocabulary') as { EXPAND_DEFAULT_SUFFIX: string };

type Obj = Record<string, unknown>;

const present = (v: unknown): boolean => v !== undefined && v !== null;

/** The output column a groupBy entry produces. */
export function groupByAlias(g: Obj): string | null {
    if (typeof g.as === 'string' && g.as) return g.as;
    if (typeof g.field !== 'string' || !g.field) return null;
    const name = present(g.relatedField) ? `${g.field}_${g.relatedField}` : g.field;
    const suffix = g.bucket ? `_${g.bucket}` : present(g.binWidth) ? '_bin' : '';
    return `${name}${suffix}`;
}

/** The key of a record an expand entry lands in. */
export function expandAlias(entry: Obj): string | null {
    if (typeof entry.as === 'string' && entry.as) return entry.as;
    return typeof entry.field === 'string' && entry.field ? `${entry.field}${EXPAND_DEFAULT_SUFFIX}` : null;
}
