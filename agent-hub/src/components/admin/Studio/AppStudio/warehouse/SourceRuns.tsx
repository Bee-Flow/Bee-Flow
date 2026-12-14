/**
 * The loads of one source, newest first: status, rows, duration, what happened and start. What
 * happened is a sentence (what went wrong and what to do); the code and the source's own text are
 * under "Details", never shown bare. The one list of loads, in the Sources tab and in the source panel.
 */
import useTranslation from '@/hooks/useTranslation';
import { StatusPill } from '@/ui/StatusPill';
import type { DataRun, SourceView, WarehouseApi } from '@/api/studioWarehouse';
import { durationText, runOutcomeText, runPill, runRowsText } from './sourcesModel';
import { useWarehouseRuns } from './warehouseQueries';

type T = ReturnType<typeof useTranslation>['t'];

const MUTED = 'text-xs text-[var(--text-tertiary)]';
const CELL = 'px-2 py-1.5 text-left align-top';

export default function SourceRuns({ api, appId, source, heading = true }: { api: WarehouseApi; appId: string | undefined; source: SourceView; heading?: boolean }) {
    const { t } = useTranslation();
    const q = useWarehouseRuns(api, appId, source.id);
    const runs: DataRun[] = q.data ?? [];
    const title = t('studio_warehouse.runs.title', 'Loads of {name}', { name: source.name });
    return (
        <section className="studio-load-history" aria-label={title}>
            {heading ? <h3 className="mb-1 text-sm font-medium text-[var(--text-primary)]">{title}</h3> : null}
            {q.error ? <p className={MUTED} role="alert">{t('studio_workspace.runsUnavailable', 'Load history is unavailable.')}</p> : null}
            {q.isPending ? <p className={MUTED}>{t('studio_warehouse.loading', 'Loading the sources…')}</p> : null}
            {!runs.length && !q.isPending && !q.error ? <p className={MUTED}>{t('studio_warehouse.runs.none', 'This source has not loaded yet.')}</p> : null}
            {runs.length ? (
                <div className="overflow-x-auto"><table className="w-full text-xs text-[var(--text-secondary)]">
                    <thead>
                        <tr className="text-[var(--text-tertiary)]">
                            <th className={CELL}>{t('studio_warehouse.runs.col.status', 'Status')}</th>
                            <th className={CELL}>{t('studio_warehouse.runs.col.rows', 'Rows')}</th>
                            <th className={CELL}>{t('studio_warehouse.runs.col.duration', 'Duration')}</th>
                            <th className={CELL}>{t('studio_warehouse.runs.col.error', 'What happened')}</th>
                            <th className={CELL}>{t('studio_warehouse.runs.col.started', 'Started')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {runs.map((r) => (
                            <tr key={r.jobId} className="border-t border-[var(--border-default)]" data-run-status={r.status}>
                                <td className={CELL}><StatusPill {...runPill(r, t)} /></td>
                                <td className={CELL}>{runRowsText(r, t)}</td>
                                <td className={CELL}>{durationText(r.durationMs)}</td>
                                <td className={CELL}><Outcome run={r} t={t} /></td>
                                <td className={CELL}>{r.startedAt ? new Date(r.startedAt).toLocaleString() : ''}</td>
                            </tr>
                        ))}
                    </tbody>
                </table></div>
            ) : null}
        </section>
    );
}

/** The sentence of what happened, and the code and the source's own text on request. */
function Outcome({ run, t }: { run: DataRun; t: T }) {
    const sentence = runOutcomeText(run, t);
    if (!run.errorCode && !run.error) return <>{sentence}</>;
    return (
        <div className="flex flex-col gap-1">
            <span className="text-[var(--text-primary)]">{sentence}</span>
            <details className={MUTED}>
                <summary className="cursor-pointer">{t('studio_warehouse.runs.details', 'Details')}</summary>
                {run.errorCode ? <div>{t('studio_warehouse.runs.details_code', 'Code: {code}', { code: run.errorCode })}</div> : null}
                {run.error ? <div className="break-words">{run.error}</div> : null}
            </details>
        </div>
    );
}
