import { X } from 'lucide-react';
import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { usePortalRoot } from '@/components/shared/portalRoot';
import useTranslation from '@/hooks/useTranslation';
import AppPortalScope from '../AppPortalScope';
import { useReportRead, type RowColumn, type RowsAnswer, type RowsRead } from '../reportReads';

/**
 * "Rows behind this number": the rows of the table that one number counted, in a panel on the
 * right. The server lists them under the viewer's own access (server/appStudio/measureReport.mts),
 * so the list holds only the rows and the columns this viewer may read; numbers and dates are
 * written in the person's language.
 */

const DAY = /^(\d{4})-(\d{2})-(\d{2})(?:T00:00:00(?:\.0+)?Z)?$/;

/** A field name written as a person would: "ordered_on" as "Ordered on". */
export function humanize(label: string): string {
    if (!label || /[\sA-Z]/.test(label)) return label;
    const words = label.replace(/_/g, ' ');
    return words.charAt(0).toUpperCase() + words.slice(1);
}

type Say = (key: string, fallback: string) => string;

/** One cell in the person's language. */
export function cellText(column: RowColumn, value: unknown, locale: string | undefined, say: Say): string {
    if (value === null || value === undefined || value === '') return '–';
    if (column.type === 'number') return Number.isFinite(Number(value)) ? new Intl.NumberFormat(locale).format(Number(value)) : String(value);
    if (column.type === 'bool') return value === true || value === 'true' ? say('studio_reports.rows.yes', 'Yes') : say('studio_reports.rows.no', 'No');
    if (column.type === 'date' && typeof value === 'string') {
        const day = DAY.exec(value);
        if (day) return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3]))));
        const at = new Date(value);
        return Number.isNaN(at.getTime()) ? value : new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(at);
    }
    return String(value);
}

function RowsTable({ data, locale, say }: { data: RowsAnswer; locale: string | undefined; say: Say }) {
    return (
        <table className="w-full border-collapse text-sm">
            <thead>
                <tr>{data.columns.map((c) => <th key={c.key} scope="col" className={`sticky top-0 border-b border-[var(--border-default)] bg-[var(--bg-primary)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] ${c.type === 'number' ? 'text-right' : 'text-left'}`}>{humanize(c.label)}</th>)}</tr>
            </thead>
            <tbody>
                {data.rows.map((row, i) => (
                    <tr key={i} className="border-b border-[var(--border-default)]">
                        {data.columns.map((c) => <td key={c.key} className={`px-3 py-1.5 text-[var(--text-primary)] ${c.type === 'number' ? 'text-right tabular-nums' : ''}`}>{cellText(c, row[c.key], locale, say)}</td>)}
                    </tr>
                ))}
            </tbody>
        </table>
    );
}

function Panel({ read, title, onClose }: { read: RowsRead; title: string; onClose: () => void }) {
    const { t, locale } = useTranslation();
    const portalRoot = usePortalRoot();
    const answer = useReportRead<RowsAnswer>(read);
    useEffect(() => {
        const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [onClose]);
    const say: Say = (key, fallback) => t(key, fallback);
    const data = answer.data;
    const count = (n: number) => new Intl.NumberFormat(locale || undefined).format(n);
    const summary = !data ? null
        : data.truncated ? t('studio_reports.rows.shown_of', 'The first {shown} of {total} rows', { shown: count(data.rows.length), total: count(data.total) })
            : t('studio_reports.rows.count', '{count} rows', { count: count(data.total) });
    const note = answer.isLoading ? t('studio_reports.rows.loading', 'Loading the rows…')
        : answer.isError ? t('studio_reports.rows.failed', 'The rows could not be loaded.')
            : data && data.rows.length === 0 ? t('studio_reports.rows.empty', 'There are no rows behind this number.') : null;
    const panel = (
        <aside role="dialog" aria-label={t('studio_reports.rows.title', 'Rows behind this number')} data-app-rows-panel="" className="fixed top-0 right-0 bottom-0 z-[60] flex w-[min(520px,100vw)] flex-col border-l border-[var(--border-default)] bg-[var(--bg-primary)] shadow-xl">
            <header className="flex items-start justify-between gap-3 border-b border-[var(--border-default)] px-4 py-3">
                <div className="min-w-0">
                    <h2 className="text-sm font-semibold text-[var(--text-primary)]">{t('studio_reports.rows.title', 'Rows behind this number')}</h2>
                    <p className="truncate text-xs text-[var(--text-muted)]">{title}</p>
                    {summary ? <p className="text-xs text-[var(--text-secondary)]" data-app-rows-count={data?.total}>{summary}</p> : null}
                </div>
                <button type="button" className="rounded p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]" aria-label={t('studio_reports.rows.close', 'Close')} onClick={onClose}><X className="h-4 w-4" aria-hidden="true" /></button>
            </header>
            <div className="min-h-0 flex-1 overflow-auto">
                {note ? <p className="p-4 text-sm text-[var(--text-muted)]">{note}</p> : null}
                {data && data.rows.length > 0 ? <RowsTable data={data} locale={locale || undefined} say={say} /> : null}
            </div>
        </aside>
    );
    return portalRoot ? createPortal(panel, portalRoot) : panel;
}

/** The panel, open while `read` is set. */
export default function RowsBehindPanel({ read, title, onClose }: { read: RowsRead | null; title: string; onClose: () => void }) {
    return (
        <AppPortalScope open={!!read}>
            {read ? <Panel read={read} title={title} onClose={onClose} /> : null}
        </AppPortalScope>
    );
}
