import { useMailFileImportLog } from '@/api/queries/mailFileImportLog';
import type { MailFileImportEntry } from '@/api/queries/mailFileImportLog';
import useRelativeTime from '@/hooks/useRelativeTime';
import useTranslation from '@/hooks/useTranslation';

type Translate = ReturnType<typeof useTranslation>['t'];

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
        no_matching_columns: t('studio_mail_import.why_no_matching_columns', 'no column matches a field of the table'),
        over_file_cap: t('studio_mail_import.why_over_file_cap', 'too many files in one sync; it comes in the next one'),
        provider_failed: t('studio_mail_import.why_provider_failed', 'the mailbox did not answer'),
        write_refused: t('studio_mail_import.why_write_refused', 'the table did not accept the rows'),
    };
}

function EntryLine({ entry }: { entry: MailFileImportEntry }) {
    const { t } = useTranslation();
    const ago = useRelativeTime();
    const skipped = entry.outcome === 'skipped';
    const reason = (entry.code && reasonsOf(t)[entry.code]) || entry.message || '';
    return (
        <li className="flex flex-wrap items-baseline gap-x-2 text-xs">
            <span className="font-medium text-[var(--text-primary)]">{entry.file}</span>
            <span className="text-[var(--text-tertiary)]">{ago(entry.at)}</span>
            {skipped
                ? <span className="font-medium text-[var(--error)]">{t('studio_mail_import.log_skipped', 'Skipped: {reason}', { reason })}</span>
                : <span className="text-[var(--text-secondary)]">{t('studio_mail_import.log_rows', '{n} rows imported', { n: entry.rows })}</span>}
        </li>
    );
}

/** "Recent files": what the import did with the files of earlier syncs, so a list that never arrived is not silent. */
export default function MailboxImportLog({ appId, connectorId }: { appId: string | null; connectorId: string }) {
    const { t } = useTranslation();
    const log = useMailFileImportLog(appId, connectorId, true);
    const entries = log.data || [];
    return (
        <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-[var(--text-secondary)]">{t('studio_mail_import.log_title', 'Recent files')}</span>
            {log.isError ? <p role="alert" className="text-xs text-[var(--warning)]">{t('studio_mail_import.log_failed', 'The list could not be loaded.')}</p> : null}
            {!log.isError && !log.isLoading && !entries.length ? <p className="text-xs text-[var(--text-tertiary)]">{t('studio_mail_import.log_empty', 'No file has come in yet.')}</p> : null}
            {entries.length ? <ul className="flex flex-col gap-1">{entries.map((e) => <EntryLine key={e.id} entry={e} />)}</ul> : null}
        </div>
    );
}
