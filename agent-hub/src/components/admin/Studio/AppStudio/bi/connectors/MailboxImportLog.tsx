import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, Loader2, RotateCcw } from 'lucide-react';
import { IMPORT_AGAIN_WATCH_MS, stillWatching, useImportAgain, useImportNow, useMailFileImportLog } from '@/api/queries/mailFileImportLog';
import type { ImportAgainWatch, ImportNowAnswer, MailFileImportEntry } from '@/api/queries/mailFileImportLog';
import useRelativeTime from '@/hooks/useRelativeTime';
import useTranslation from '@/hooks/useTranslation';
import { countsText, failureLines, filterFailureLines, num, reasonOf } from './mailboxImportLogText';

type Translate = ReturnType<typeof useTranslation>['t'];

/** Files the list shows before "Show earlier files". */
const SHOWN_FIRST = 3;

/** The progress bar of a file on its way in: a thin neutral line, the same in every browser. */
const BAR = 'h-1 w-32 appearance-none overflow-hidden rounded-full bg-[var(--border-default)] [&::-moz-progress-bar]:bg-[var(--text-secondary)] [&::-webkit-progress-bar]:bg-[var(--border-default)] [&::-webkit-progress-value]:bg-[var(--text-secondary)]';

/** What the list does around a button that starts an import: note the newest entry on a press, and wait when the import goes on. */
interface StartHooks {
    onPress: () => void;
    onStarted: () => void;
}

function ImportAgainButton({ appId, connectorId, entry, hooks }: { appId: string; connectorId: string; entry: MailFileImportEntry; hooks: StartHooks }) {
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

/** What "Import the newest file now" found when it imported nothing, or null when the list shows the outcome. */
function nowNote(answer: ImportNowAnswer | undefined, t: Translate): string | null {
    if (!answer || answer.outcome !== 'none') return null;
    if (answer.code === 'sync_imports') return t('studio_mail_import.now_sync_imports', '“{file}” came with mail that is not in the app yet: the next refresh imports it. Use “Refresh now” below to have it at once.', { file: answer.file || '' });
    if (answer.code === 'already_imported') return t('studio_mail_import.now_already', '“{file}” is the newest matching file and it is in the table already. Nothing was added.', { file: answer.file || '' });
    return t('studio_mail_import.no_matching_file', 'No attached file in the recent mail matches these settings.');
}

type ImportNow = ReturnType<typeof useImportNow>;

/** "Import the newest file now": also for a file whose mail came in before the import was switched on. */
function ImportNowButton({ now, onPress }: { now: ImportNow; onPress: () => void }) {
    const { t } = useTranslation();
    return (
        <button type="button" onClick={() => { onPress(); now.mutate(); }} disabled={now.isPending}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-[var(--border-default)] px-2.5 py-1.5 text-sm text-[var(--text-primary)] disabled:opacity-50">
            {now.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Download className="h-3.5 w-3.5" aria-hidden="true" />}
            {t('studio_mail_import.import_now', 'Import the newest file now')}
        </button>
    );
}

/** The mark in front of a file: done, on its way in, or skipped. */
function EntryMark({ outcome }: { outcome: MailFileImportEntry['outcome'] }) {
    if (outcome === 'importing') return <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-[var(--text-secondary)]" aria-hidden="true" />;
    if (outcome === 'skipped') return <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--error)]" aria-hidden="true" />;
    return <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />;
}

/** What happened to the file: its counts, how far it is (with a bar), or why it was skipped. */
function EntryStatus({ entry }: { entry: MailFileImportEntry }) {
    const { t } = useTranslation();
    if (entry.outcome === 'skipped') {
        return <span className="font-medium text-[var(--error)]">{t('studio_mail_import.log_skipped', 'Skipped: {reason}', { reason: reasonOf(entry, t) })}</span>;
    }
    if (entry.outcome !== 'importing') return <span className="text-[var(--text-secondary)]">{countsText(entry, t)}</span>;
    const total = Number(entry.counts?.total) || 0;
    const label = t('studio_mail_import.log_importing', 'Importing: {done} of {total} rows', { done: num(entry.rows), total: num(total) });
    return (
        <span className="flex flex-wrap items-center gap-2 text-[var(--text-secondary)]">
            {label}
            {total ? <progress className={BAR} value={entry.rows} max={total} aria-label={label} /> : null}
        </span>
    );
}

/** Which rows failed, behind a toggle, so the owner can fix the rule or the filter. */
function Failures({ lines, total, summary }: { lines: string[]; total: number; summary: string }) {
    const { t } = useTranslation();
    if (!lines.length) return null;
    const more = total - lines.length;
    return (
        <details className="text-[var(--text-secondary)]">
            <summary className="cursor-pointer w-fit">{summary}</summary>
            <ul className="mt-1 flex flex-col gap-0.5 pl-3">
                {lines.map((line, i) => <li key={i}>{line}</li>)}
                {more > 0 ? <li>{t('studio_mail_import.log_failures_more', 'and {n} more', { n: num(more) })}</li> : null}
            </ul>
        </details>
    );
}

function EntryLine({ entry, appId, connectorId, hooks }: { entry: MailFileImportEntry; appId: string; connectorId: string; hooks: StartHooks }) {
    const { t } = useTranslation();
    const ago = useRelativeTime();
    return (
        <li className="flex items-start gap-2 text-xs">
            <EntryMark outcome={entry.outcome} />
            <div className="flex min-w-0 flex-col gap-0.5">
                <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-medium text-[var(--text-primary)]">{entry.file}</span>
                    <span className="text-[var(--text-tertiary)]">{ago(entry.at)}</span>
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <EntryStatus entry={entry} />
                    {entry.canImportAgain ? <ImportAgainButton appId={appId} connectorId={connectorId} entry={entry} hooks={hooks} /> : null}
                </div>
                <Failures lines={failureLines(entry, t)} total={Number(entry.counts?.deriveErrors) || 0} summary={t('studio_mail_import.log_failures_show', 'Show which rows')} />
                <Failures lines={filterFailureLines(entry, t)} total={Number(entry.counts?.filterErrors) || 0}
                    summary={t('studio_mail_import.log_filter_failures_show', 'Show the rows the filter failed on ({n})', { n: num(entry.counts?.filterErrors) })} />
            </div>
        </li>
    );
}

/** The files, the newest few first and the rest behind "Show earlier files". */
function EntryList({ entries, appId, connectorId, hooks }: { entries: MailFileImportEntry[]; appId: string; connectorId: string; hooks: StartHooks }) {
    const { t } = useTranslation();
    const [all, setAll] = useState(false);
    const shown = all ? entries : entries.slice(0, SHOWN_FIRST);
    return (
        <>
            <ul className="flex flex-col gap-2">{shown.map((e) => <EntryLine key={e.id} entry={e} appId={appId} connectorId={connectorId} hooks={hooks} />)}</ul>
            {entries.length > shown.length ? (
                <button type="button" onClick={() => setAll(true)} className="w-fit text-xs text-[var(--text-secondary)] underline">
                    {t('studio_mail_import.log_show_earlier', 'Show {n} earlier files', { n: entries.length - shown.length })}
                </button>
            ) : null}
        </>
    );
}

/** An import that went on in the background: the list is read again until its entry has an outcome. */
function useStartWatch(entries: MailFileImportEntry[], watch: ImportAgainWatch | null, setWatch: (w: ImportAgainWatch | null) => void): StartHooks {
    const newestAtPress = useRef(0);
    useEffect(() => {
        if (!watch) return undefined;
        const timer = setTimeout(() => setWatch(null), Math.max(0, watch.until - Date.now()));
        return () => clearTimeout(timer);
    }, [watch, setWatch]);
    return {
        onPress: () => { newestAtPress.current = Math.max(0, ...entries.map((e) => Number(e.id) || 0)); },
        onStarted: () => setWatch({ afterId: newestAtPress.current, until: Date.now() + IMPORT_AGAIN_WATCH_MS }),
    };
}

/** What the list says above its files: a failed start, what "Import now" found, a list that did not load, a file on its way in, or how a first file gets in. */
function LogNotes({ now, note, unloaded, waiting, empty }: { now: ImportNow; note: string | null; unloaded: boolean; waiting: boolean; empty: boolean }) {
    const { t } = useTranslation();
    return (
        <>
            {now.isError ? <p role="alert" className="text-xs text-[var(--warning)]">{now.error?.message || t('studio_mail_import.import_now_failed', 'The import did not start.')}</p> : null}
            {note ? <p role="status" className="text-xs text-[var(--text-secondary)]">{note}</p> : null}
            {unloaded ? <p role="alert" className="text-xs text-[var(--warning)]">{t('studio_mail_import.log_failed', 'The list could not be loaded.')}</p> : null}
            {waiting ? <p role="status" className="text-xs text-[var(--text-secondary)]">{t('studio_mail_import.import_started', 'The file is on its way in. The list shows how far it is.')}</p> : null}
            {empty && !waiting && !note ? (
                <p className="text-xs text-[var(--text-secondary)]">
                    {t('studio_mail_import.log_empty_guide', 'No file has been imported yet. A matching file in new mail is imported by itself at the next refresh. A file that is already in the mailbox is not: use “Import the newest file now” for it.')}
                </p>
            ) : null}
        </>
    );
}

/**
 * "Imported files": what the import did with each file, newest first, so a list that never
 * arrived is not silent. "Import the newest file now" brings in a file that is already in the
 * mailbox, which a refresh leaves alone because it only takes the files of new mail.
 */
export default function MailboxImportLog({ appId, connectorId }: { appId: string; connectorId: string }) {
    const { t } = useTranslation();
    const [watch, setWatch] = useState<ImportAgainWatch | null>(null);
    const log = useMailFileImportLog(appId, connectorId, true, watch);
    const entries = log.data || [];
    const hooks = useStartWatch(entries, watch, setWatch);
    const now = useImportNow(appId, connectorId, hooks.onStarted);
    const waiting = stillWatching(watch, entries) && !entries.some((e) => e.outcome === 'importing');
    return (
        <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium text-[var(--text-primary)]">{t('studio_mail_import.log_heading', 'Imported files')}</span>
                <ImportNowButton now={now} onPress={hooks.onPress} />
            </div>
            {/* A read that fails while the list is shown (a poll during a long import) keeps the list; the next poll tries again. */}
            <LogNotes now={now} note={nowNote(now.data, t)} unloaded={log.isError && !entries.length} waiting={waiting}
                empty={!log.isError && !log.isLoading && !entries.length} />
            {entries.length ? <EntryList entries={entries} appId={appId} connectorId={connectorId} hooks={hooks} /> : null}
        </div>
    );
}
