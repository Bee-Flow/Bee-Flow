// The words of Access and privacy (AccessPrivacyView): a cell of the access grid as a phrase, why a
// column is personal, how long its rows are kept, what View as counted, and the receipt of an erasure
// as text the owner keeps. Pure functions over the server's answers; no personal value is ever in
// what they are given, so none can end up in what they write.

import type { GridCell, RegisterColumn, ErasureReceipt, ViewAsTable } from '@/api/studioWarehousePrivacy';
import type useTranslation from '@/hooks/useTranslation';

export type T = ReturnType<typeof useTranslation>['t'];

/** The columns a table was searched in, as a phrase; nothing when none are known. */
export function searchedText(columns: string[] | undefined, t: T): string {
    return columns?.length ? t('studio_privacy.erasure.searched_in', 'searched in {columns}', { columns: columns.join(', ') }) : '';
}

/** A cell of the grid as a phrase: all rows, own rows, rows where a rule holds, no access; and hidden columns. */
export function cellText(cell: GridCell | undefined, t: T): string {
    if (!cell || cell.reads === 'none') return t('studio_privacy.cell.none', 'No access');
    const base = cell.rule
        ? t('studio_privacy.cell.rule', 'Rows where a rule holds')
        : cell.reads === 'own' ? t('studio_privacy.cell.own', 'Own rows') : t('studio_privacy.cell.all', 'All rows');
    if (!cell.hidden.length) return base;
    if (cell.hidden.length === 1) return t('studio_privacy.cell.hidden_one', '{base} · 1 column hidden', { base });
    return t('studio_privacy.cell.hidden', '{base} · {count} columns hidden', { base, count: cell.hidden.length });
}

/** The kind of personal data a column holds, in the words the sources screen uses. */
export function kindText(kind: string, t: T): string {
    return t(`studio_warehouse.kind.${kind}`, kind);
}

/** Why a column is in the register. */
export function originText(c: RegisterColumn, t: T): string {
    if (c.origin === 'marked') return t('studio_privacy.origin.marked', 'Marked as personal at its source');
    if (c.origin === 'name') return t('studio_privacy.origin.name', 'Recognised by its name');
    const from = c.from.map((f) => `${f.table} · ${f.column}`).join(', ');
    return from ? t('studio_privacy.origin.inherited', 'Made from {from}', { from }) : t('studio_privacy.origin.inherited_unknown', 'Made from a personal column');
}

export function retentionText(c: RegisterColumn, t: T): string {
    if (c.retention === 'with_source') return t('studio_privacy.retention.with_source', 'As long as the source keeps sending it');
    if (c.retention === 'until_refresh') return t('studio_privacy.retention.until_refresh', 'Until the next refresh of the tables it comes from');
    return t('studio_privacy.retention.unknown', 'Not known: no rule removes these rows');
}

/** What View as counted for one table. */
export function viewAsText(row: ViewAsTable, t: T): string {
    if (!row.readable) return t('studio_privacy.view_as.no_access', 'No access');
    if (row.note === 'linked') return t('studio_privacy.view_as.linked', 'Counted where the table lives');
    if (row.note === 'count_failed' || row.rows === null) return t('studio_privacy.view_as.not_counted', 'Could not be counted');
    if (row.total === null) return t('studio_privacy.view_as.rows', '{rows} rows', { rows: row.rows });
    return t('studio_privacy.view_as.rows_of', '{rows} of {total} rows', { rows: row.rows, total: row.total });
}

/**
 * The receipt of an erasure as plain text: when, which tables and how many rows, which model tables
 * fill again, which pictures in time lost their past periods, and what stays outside. It names tables and counts, never the person.
 */
export function receiptText(r: ErasureReceipt, appName: string, t: T): string {
    const refilled = r.models.filter((m) => m.refilled);
    const lost = r.models.filter((m) => !m.refilled);
    const lines = [
        t('studio_privacy.receipt.title', 'Erasure receipt'),
        t('studio_privacy.receipt.app', 'App: {name}', { name: appName }),
        t('studio_privacy.receipt.id', 'Receipt: {id}', { id: r.receiptId }),
        t('studio_privacy.receipt.at', 'Erased at: {at}', { at: r.at }),
        '',
        t('studio_privacy.receipt.tables', 'Removed from loaded data:'),
        ...r.tables.map((x) => `- ${x.name}: ${[t('studio_privacy.receipt.table_rows', '{rows} rows, {rejects} set-aside values', { rows: x.rows, rejects: x.rejects }), searchedText(x.columns, t)].filter(Boolean).join('; ')}`),
        '',
        t('studio_privacy.receipt.models', 'Model tables made from it, refreshed without the person:'),
        ...(refilled.length ? refilled.map((m) => `- ${m.name}`) : [`- ${t('studio_privacy.receipt.none', 'none')}`]),
        '',
        ...(lost.length ? [t('studio_privacy.receipt.lost', 'Pictures in time emptied, whose past periods cannot be filled again:'), ...lost.map((m) => `- ${m.name}`), ''] : []),
        t('studio_privacy.receipt.outside', 'Not changed from here:'),
        ...r.outside.appTables.map((x) => `- ${t('studio_privacy.receipt.app_table', '{name} (a table of the app itself: remove the rows there)', { name: x.name })}`),
        ...r.outside.sources.map((x) => `- ${t('studio_privacy.receipt.source', '{name} (the system the data comes from)', { name: x.name })}`),
        ...r.outside.unsearchable.map((x) => `- ${t('studio_privacy.receipt.unsearchable', '{name} (no column of it is marked personal, so it was not searched)', { name: x.name })}`),
        '',
        t('studio_privacy.receipt.skip', 'The person is kept out of later loads of these tables.'),
    ];
    return `${lines.join('\n')}\n`;
}
