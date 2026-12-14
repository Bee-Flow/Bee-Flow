/**
 * The rows behind one number of a measure, in its panel, without the assistant: read-only, through
 * the data batch's `measureRows` read (server appStudio/measureReport.mts), so the rows and the
 * columns are the ones this person's role may read, the same rule a screen of the app follows. A
 * page holds at most the server's STUDIO_REPORT_DRILL_MAX_ROWS rows; Next and Previous page on.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { IconButton } from '@/ui/IconButton';
import { cellText, humanize } from '../runtime/components/RowsBehindPanel';
import { previewErrorText } from './useModelSave';
import { readRowsPage } from './measureApi';

/** What one number opens: a title and the read of its rows ({ measure, by?, at?, range? }). */
export interface Drill { title: string; read: Record<string, unknown> }

export default function MeasureRowsPanel({ appId, drill, onClose }: { appId: string; drill: Drill; onClose: () => void }) {
    const { t, locale } = useTranslation();
    const [offset, setOffset] = useState(0);
    const [pages, setPages] = useState<number[]>([]);
    const page = useQuery({
        queryKey: ['studio-measure-rows', appId, JSON.stringify(drill.read), offset],
        queryFn: ({ signal }) => readRowsPage(appId, drill.read, offset, signal),
        retry: false,
        staleTime: 30_000,
    });
    const data = page.data;
    const count = (n: number) => new Intl.NumberFormat(locale || undefined).format(n);
    const say = (key: string, fallback: string) => t(key, fallback);
    const next = () => { if (data) { setPages([...pages, offset]); setOffset(offset + data.rows.length); } };
    const back = () => { setOffset(pages.at(-1) ?? 0); setPages(pages.slice(0, -1)); };
    return (
        <section className="flex flex-col gap-2 rounded-md border border-[var(--border-default)] p-3" data-testid="measure-rows" aria-label={t('studio_reports.rows.title', 'Rows behind this number')}>
            <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                    <h3 className="text-sm font-medium text-[var(--text-primary)]">{t('studio_reports.rows.title', 'Rows behind this number')}</h3>
                    <p className="truncate text-xs text-[var(--ui-text-muted)]">{drill.title}</p>
                </div>
                <IconButton icon={X} label={t('studio_reports.rows.close', 'Close')} onClick={onClose} />
            </div>
            {page.isLoading ? <p className="text-sm text-[var(--ui-text-muted)]">{t('studio_reports.rows.loading', 'Loading the rows…')}</p> : null}
            {page.isError ? <p className="text-sm text-[var(--ui-danger)]" role="alert">{previewErrorText(page.error, t)}</p> : null}
            {data && data.rows.length === 0 ? <p className="text-sm text-[var(--ui-text-muted)]">{t('studio_reports.rows.empty', 'There are no rows behind this number.')}</p> : null}
            {data && data.rows.length ? (
                <>
                    <p className="text-xs text-[var(--text-secondary)]" data-testid="measure-rows-count">
                        {t('studio_measures.rows_range', 'Rows {from} to {to} of {total}', { from: count(offset + 1), to: count(offset + data.rows.length), total: count(data.total) })}
                    </p>
                    <div className="max-h-80 overflow-auto">
                        <table className="w-full border-collapse text-sm">
                            <thead>
                                <tr>{data.columns.map((c) => <th key={c.key} scope="col" className={`sticky top-0 border-b border-[var(--border-default)] bg-[var(--bg-primary)] px-2 py-1 text-xs font-medium text-[var(--text-secondary)] ${c.type === 'number' ? 'text-right' : 'text-left'}`}>{humanize(c.label)}</th>)}</tr>
                            </thead>
                            <tbody>
                                {data.rows.map((row, i) => (
                                    <tr key={offset + i} className="border-b border-[var(--border-default)]">
                                        {data.columns.map((c) => <td key={c.key} className={`px-2 py-1 text-[var(--text-primary)] ${c.type === 'number' ? 'text-right tabular-nums' : ''}`}>{cellText(c, row[c.key], locale || undefined, say)}</td>)}
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </>
            ) : null}
            {offset > 0 || data?.truncated ? (
                <div className="flex items-center gap-2">
                    <Button size="sm" variant="secondary" disabled={offset === 0 || page.isFetching} onClick={back}>{t('studio_measures.rows_previous', 'Previous')}</Button>
                    <Button size="sm" variant="secondary" disabled={!data?.truncated || page.isFetching} onClick={next}>{t('studio_measures.rows_next', 'Next')}</Button>
                </div>
            ) : null}
        </section>
    );
}
