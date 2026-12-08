import { useEffect, useRef, useState } from 'react';
import { Loader2, RotateCcw } from 'lucide-react';
import { IMPORT_AGAIN_WATCH_MS, stillWatching, useImportAgain, useMailFileImportLog } from '@/api/queries/mailFileImportLog';
import type { ImportAgainWatch, MailFileImportEntry } from '@/api/queries/mailFileImportLog';
import useRelativeTime from '@/hooks/useRelativeTime';
import useTranslation from '@/hooks/useTranslation';

type Translate = ReturnType<typeof useTranslation>['t'];

const MB = 1024 * 1024;
const num = (n: number | null | undefined): string => (Number(n) || 0).toLocaleString();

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

function reasonOf(entry: MailFileImportEntry, t: Translate): string {
    return limitReason(entry, t) || partialReason(entry, t) || (entry.code && reasonsOf(t)[entry.code]) || entry.message || '';
}

/** "310,204 rows: 1,512 new, 3,870 updated, 304,822 unchanged", with what was removed, folded or skipped. */
function countsText(entry: MailFileImportEntry, t: Translate): string {
    const c = entry.counts;
    if (!c || c.total === undefined || c.inserted === undefined) return t('studio_mail_import.log_rows', '{n} rows imported', { n: entry.rows });
    const parts = [t('studio_mail_import.log_counts', '{total} rows: {inserted} new, {updated} updated, {unchanged} unchanged', {
        total: num(c.total), inserted: num(c.inserted), updated: num(c.updated), unchanged: num(c.unchanged),
    })];
    if (c.removed) parts.push(t('studio_mail_import.log_count_removed', '{n} no longer in the file, removed', { n: num(c.removed) }));
    if (c.folded) parts.push(t('studio_mail_import.log_count_folded', '{n} listed twice, the last one kept', { n: num(c.folded) }));
    if (c.emptyKeys) parts.push(t('studio_mail_import.log_count_empty', '{n} without a value to match on, skipped', { n: num(c.emptyKeys) }));
    return parts.join('; ');
}

/** What the list does around "Import again": note the newest entry on a press, and wait when the import goes on. */
interface AgainHooks {
    onPress: () => void;
    onStarted: () => void;
}

function ImportAgainButton({ appId, connectorId, entry, hooks }: { appId: string; connectorId: string; entry: MailFileImportEntry; hooks: AgainHooks }) {
    const { t } = useTranslation();
    // The list says when the import goes on in the background: this button is gone by then (the entry was claimed).
    const again = useImportAgain(appId, connectorId, hooks.onStarted);
    return (
        <>
            <button type="button" onClick={() => { hooks.onPress(); again.mutate(entry.id); }} disabled={again.isPending || again.isSuccess}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-default)] px-2 py-0.5 text-xs text-[var(--text-primary)] disabled:opacity-50">
                {again.isPending ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> : <RotateCcw className="h-3 w-3" aria-hidden="true" />}
                {t('studio_mail_import.import_again', 'Import again')}
            </button>
            {again.isError ? <span role="alert" className="text-xs text-[var(--warning)]">{again.error?.message || t('studio_mail_import.import_again_failed', 'Importing again did not work.')}</span> : null}
        </>
    );
}

function EntryLine({ entry, appId, connectorId, hooks }: { entry: MailFileImportEntry; appId: string; connectorId: string; hooks: AgainHooks }) {
    const { t } = useTranslation();
    const ago = useRelativeTime();
    let status;
    if (entry.outcome === 'skipped') {
        status = <span className="font-medium text-[var(--error)]">{t('studio_mail_import.log_skipped', 'Skipped: {reason}', { reason: reasonOf(entry, t) })}</span>;
    } else if (entry.outcome === 'importing') {
        status = <span className="text-[var(--text-secondary)]">{t('studio_mail_import.log_importing', 'Importing: {done} of {total} rows', { done: num(entry.rows), total: num(entry.counts?.total) })}</span>;
    } else {
        status = <span className="text-[var(--text-secondary)]">{countsText(entry, t)}</span>;
    }
    return (
        <li className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs">
            <span className="font-medium text-[var(--text-primary)]">{entry.file}</span>
            <span className="text-[var(--text-tertiary)]">{ago(entry.at)}</span>
            {status}
            {entry.canImportAgain ? <ImportAgainButton appId={appId} connectorId={connectorId} entry={entry} hooks={hooks} /> : null}
        </li>
    );
}

/** "Recent files": what the import did with the files of earlier syncs, so a list that never arrived is not silent. */
export default function MailboxImportLog({ appId, connectorId }: { appId: string | null; connectorId: string }) {
    const { t } = useTranslation();
    // An "Import again" that went on in the background: the list is read again until its entry has an outcome.
    const [watch, setWatch] = useState<ImportAgainWatch | null>(null);
    const newestAtPress = useRef(0);
    const log = useMailFileImportLog(appId, connectorId, true, watch);
    const entries = log.data || [];
    const hooks: AgainHooks = {
        onPress: () => { newestAtPress.current = Math.max(0, ...entries.map((e) => Number(e.id) || 0)); },
        onStarted: () => setWatch({ afterId: newestAtPress.current, until: Date.now() + IMPORT_AGAIN_WATCH_MS }),
    };
    useEffect(() => {
        if (!watch) return undefined;
        const timer = setTimeout(() => setWatch(null), Math.max(0, watch.until - Date.now()));
        return () => clearTimeout(timer);
    }, [watch]);
    const waiting = stillWatching(watch, entries) && !entries.some((e) => e.outcome === 'importing');
    return (
        <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-[var(--text-secondary)]">{t('studio_mail_import.log_title', 'Recent files')}</span>
            {log.isError ? <p role="alert" className="text-xs text-[var(--warning)]">{t('studio_mail_import.log_failed', 'The list could not be loaded.')}</p> : null}
            {waiting ? <p className="text-xs text-[var(--text-secondary)]">{t('studio_mail_import.import_again_started', 'Importing again. The list shows how far it is.')}</p> : null}
            {!log.isError && !log.isLoading && !entries.length ? <p className="text-xs text-[var(--text-tertiary)]">{t('studio_mail_import.log_empty', 'No file has come in yet.')}</p> : null}
            {entries.length && appId ? <ul className="flex flex-col gap-1">{entries.map((e) => <EntryLine key={e.id} entry={e} appId={appId} connectorId={connectorId} hooks={hooks} />)}</ul> : null}
        </div>
    );
}
