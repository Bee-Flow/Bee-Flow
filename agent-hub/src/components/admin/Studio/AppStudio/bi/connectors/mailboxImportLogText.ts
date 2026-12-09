/**
 * The words of a mailbox file import's log (MailboxImportLog.tsx): why a file was skipped, with
 * the numbers of the limit it hit, and what an imported file did to the table (the rows its row
 * filter left out included).
 */
import type { MailFileImportEntry } from '@/api/queries/mailFileImportLog';
import type { TranslateFn } from '@/hooks/useTranslation';

type Translate = TranslateFn;

const MB = 1024 * 1024;
export const num = (n: number | null | undefined): string => (Number(n) || 0).toLocaleString();

/** The reasons a file is skipped, as plain words; a code that is not listed shows the server's own sentence. */
function reasonsOf(t: Translate): Record<string, string> {
    return {
        too_large: t('studio_mail_import.why_too_large', 'the file is too large'),
        not_a_file: t('studio_mail_import.why_not_a_file', 'it is a link or an embedded item, not a file'),
        attachment_gone: t('studio_mail_import.why_attachment_gone', 'the attachment is no longer in the mailbox'),
        empty: t('studio_mail_import.why_empty', 'the file is empty'),
        not_what_it_claims: t('studio_mail_import.why_not_what_it_claims', 'the file is not what its name says'),
        malware: t('studio_mail_import.why_malware', 'it did not pass the malware scan'),
        unreadable: t('studio_mail_import.why_unreadable', 'it could not be read'),
        header_missing: t('studio_mail_import.why_header_missing', 'no header row found'),
        sheet_missing: t('studio_mail_import.why_sheet_missing', 'the worksheet was not found'),
        spreadsheet_too_large: t('studio_mail_import.why_spreadsheet_too_large', 'the spreadsheet is too large'),
        too_many_rows: t('studio_mail_import.why_too_many_rows', 'it has too many rows'),
        table_full: t('studio_mail_import.why_table_full', 'the table is full'),
        no_matching_columns: t('studio_mail_import.why_no_matching_columns', 'no column matches a field of the table'),
        key_column_missing: t('studio_mail_import.why_key_column_missing', 'the file has no column for the field rows are matched on'),
        over_file_cap: t('studio_mail_import.why_over_file_cap', 'too many files in one sync'),
        provider_failed: t('studio_mail_import.why_provider_failed', 'the mailbox did not answer'),
        write_refused: t('studio_mail_import.why_write_refused', 'the table did not accept the rows'),
        interrupted: t('studio_mail_import.why_interrupted', 'the import stopped part-way. Importing the file again finishes it without adding any row twice.'),
        import_failed: t('studio_mail_import.why_import_failed', 'the import stopped before it was done, so nothing of the file was added'),
    };
}

/** A limit's reason with its numbers ("it has 312,400 rows and the import takes at most 100,000"), when the entry has them. */
function limitReason(entry: MailFileImportEntry, t: Translate): string | null {
    const limit = Number(entry.limit) || 0;
    const total = Number(entry.counts?.total) || 0;
    if (!limit) return null;
    if (entry.code === 'too_many_rows' && total) return t('studio_mail_import.why_too_many_rows_n', 'it has {total} rows and the import takes at most {limit}. Your administrator can raise the limit.', { total: num(total), limit: num(limit) });
    if (entry.code === 'table_full' && total) return t('studio_mail_import.why_table_full_n', 'it has {total} rows and the table holds at most {limit}. Your administrator can raise the limit.', { total: num(total), limit: num(limit) });
    if (entry.code === 'too_large') return t('studio_mail_import.why_too_large_n', 'the file is larger than the {mb} MB the import takes. Your administrator can raise the limit.', { mb: num(Math.round(limit / MB)) });
    if (entry.code === 'write_refused') return t('studio_mail_import.why_write_refused_full', 'the table is full (at most {limit} rows), so nothing of the file was added. Your administrator can raise the limit.', { limit: num(limit) });
    if (entry.code === 'table_full_new') return t('studio_mail_import.why_table_full_new', 'the table holds at most {limit} rows and the new rows of the file do not fit, so none of them was added. Your administrator can raise the limit.', { limit: num(limit) });
    return null;
}

/** A file that stopped part-way, with how far it got: its rows stay until it is imported again. */
function partialReason(entry: MailFileImportEntry, t: Translate): string | null {
    const total = Number(entry.counts?.total) || 0;
    if ((entry.code !== 'import_partial' && entry.code !== 'interrupted') || !entry.rows || !total) return null;
    return t('studio_mail_import.why_import_partial', 'the import stopped after {done} of {total} rows; the rows it wrote stay in the table. Importing the file again finishes it without adding any row twice.', { done: num(entry.rows), total: num(total) });
}

export function reasonOf(entry: MailFileImportEntry, t: Translate): string {
    return limitReason(entry, t) || partialReason(entry, t) || (entry.code && reasonsOf(t)[entry.code]) || entry.message || '';
}

/** "310,204 rows: 1,512 new, 3,870 updated, 304,822 unchanged", with what was removed, folded or skipped. */
export function countsText(entry: MailFileImportEntry, t: Translate): string {
    const c = entry.counts;
    if (!c || c.total === undefined || c.inserted === undefined) return t('studio_mail_import.log_rows', '{n} rows imported', { n: entry.rows });
    const parts = [t('studio_mail_import.log_counts', '{total} rows: {inserted} new, {updated} updated, {unchanged} unchanged', {
        total: num(c.total), inserted: num(c.inserted), updated: num(c.updated), unchanged: num(c.unchanged),
    })];
    if (c.removed) parts.push(t('studio_mail_import.log_count_removed', '{n} no longer in the file, removed', { n: num(c.removed) }));
    if (c.folded) parts.push(t('studio_mail_import.log_count_folded', '{n} listed twice, the last one kept', { n: num(c.folded) }));
    if (c.emptyKeys) parts.push(t('studio_mail_import.log_count_empty', '{n} without a value to match on, skipped', { n: num(c.emptyKeys) }));
    if (c.filtered) parts.push(t('studio_mail_import.log_count_filtered', '{n} rows left out by the filter', { n: num(c.filtered) }));
    if (c.deriveErrors) parts.push(t('studio_mail_import.log_count_derive', '{n} times a rule could not fill its field, left empty', { n: num(c.deriveErrors) }));
    return parts.join('; ');
}

/**
 * The first failures of the table's rules, one line each: the row of the file, the field the rule
 * left empty (or the rule, when it fills several) and why ("Row 12, speeds: the value is not a
 * whole number").
 */
export function failureLines(entry: MailFileImportEntry, t: Translate): string[] {
    return (entry.counts?.deriveFailures || []).map((f) => t('studio_mail_import.log_failure_line', 'Row {row}, {field}: {reason}', {
        row: num(f.row), field: f.field || t('studio_mail_import.log_failure_rule', 'rule {rule}', { rule: f.rule }), reason: f.reason,
    }));
}

/** The first rows the row filter failed on (and so left out), one line each: "Row 12, the filter failed: …". */
export function filterFailureLines(entry: MailFileImportEntry, t: Translate): string[] {
    return (entry.counts?.filterFailures || []).map((f) => t('studio_mail_import.log_filter_failure_line', 'Row {row}, the filter failed: {reason}', { row: num(f.row), reason: f.reason }));
}
