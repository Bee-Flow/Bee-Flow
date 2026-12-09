/**
 * The limits both App Studio data engines (pgAppEngine.js, sqliteBlobEngine.js) hold every caller
 * to. One place, so a caller that splits its work (the derive backfill, the keyed upsert) splits by
 * the number the engines enforce instead of a copy of it.
 */

/** Statements one `batch()` (one transaction) takes at most; more is refused with an error. */
export const MAX_BATCH_STATEMENTS = 500;
