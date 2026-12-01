/**
 * The runs of an opened task ("Runs" under History, ./CoworkTaskHistory.tsx; "Earlier runs" of a task someone shared,
 * ./CoworkTaskShared.tsx): one row per run with when, its status word and one plain line. Opened, why it went that way
 * in plain words, its full result and its receipt, with "Signature
 * checked" once the receipt is signed and the chain of receipts holds.
 *
 * A run's raw error is shown only under "Technical details" in its opened row, never in a line a person reads.
 */
import { paletteItemForType } from '@/components/automation/Builder/flow/stepPalette';
import { Workflow, Sparkles, Send } from 'lucide-react';
import IntegrationLogo from '@/components/automation/Builder/flow/nodes/IntegrationLogo';
import { useId, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { listCoworkRuns } from '@/api/coworkApi';
import { fullTimestamp } from '../coworkFormat';
import { Expand, TINT } from '../coworkMotion';
import { FOCUS_INSET } from '../coworkUi';
import { taskStatusLabel } from '../coworkTaskStatus';
import { runFailed, runLine, runMarkdown, runReason, runStatus } from './coworkTaskModel';
import ResultActions from './ResultActions';
import { TechnicalDetails } from './taskRows';
import { BTN_LINK, Chevron, LABEL, META, ReceiptMark, ROW_ACTIONS, TAG_OK } from './taskUi';
import { plainStepTitle, scriptSummary } from '../coworkOverviewModel';
import { useCoworkRunTrace } from '@/api/queries/coworkPlan';
import MarkdownRenderer from '@/components/renderers/MarkdownRenderer';
import { useReceipts, useRunReceipt } from '@/api/coworkReceipts';
import type { CoworkRun } from '@/api/cowork.types';
import type { TranslateFn } from '@/hooks/useTranslation';

const SHOWN = 10;

function Receipt({ coworkId, runId, t }: { coworkId: string; runId: string; t: TranslateFn }) {
    const receipt = useRunReceipt(coworkId, runId, true).data;
    const chain = useReceipts(coworkId).data;
    if (!receipt || typeof receipt.seq !== 'number') return <span className={META}>{t('cowork_task.receipts.none', 'No receipts yet')}</span>;
    const checked = receipt.signed && !!chain?.verdict.ok;
    return (
        <span className={ROW_ACTIONS}>
            <ReceiptMark seq={receipt.seq} signed={receipt.signed} t={t} />
            {checked && <span className={TAG_OK}>{t('cowork_task.runs.signature_checked', 'Signature checked')}</span>}
        </span>
    );
}

function RunSteps({ coworkId, runId, t }: { coworkId: string; runId: string; t: TranslateFn }) {
    const trace = useCoworkRunTrace(coworkId, runId);
    if (trace.isPending) return <p role="status">{t('cowork_task.trace.loading', 'Loading run steps…')}</p>;
    if (!trace.data?.recorded) return <p>{t('cowork_task.trace.missing', 'Step details are unavailable for this run.')}</p>;
    return <ol className="list-none space-y-2 p-0">{trace.data.steps.map((step) => {
        const Icon = paletteItemForType(step.type ?? '')?.icon ?? (step.kind === 'ai' ? Sparkles : step.kind === 'deliver' ? Send : Workflow);
        return (
            <li className="flex items-start gap-2" key={step.id}>
                <span aria-hidden="true" className="mt-0.5">
                    <IntegrationLogo integrationId={step.app} fallback={<Icon size={16} />} />
                </span>
                <div>
                    {plainStepTitle(step, t)} · {step.status === 'not_reached' ? t('cowork_task.trace.skipped', 'Not reached') :
                        step.status === 'success' ? t('cowork_task.trace.done', 'Done') :
                        step.error || step.status === 'failed' || step.status === 'error' ? t('cowork_task.trace.failed', 'Failed') : step.status}
                    {step.type === 'code' && <p className="m-0 text-[13px] text-[var(--text-secondary)]">{scriptSummary(step, t)}</p>}
                    <TechnicalDetails text={step.error} t={t} />
                </div>
            </li>
        );
    })}</ol>;
}

/** What came of it in one line; whole once its row is open. */
const LineOf = ({ line, whole }: { line: string; whole: boolean }) => (
    <span className={`col-span-full row-start-2 sm:col-span-1 sm:row-start-auto min-w-0 text-[var(--text-secondary)] ${whole ? 'break-words' : 'truncate'}`} data-testid="cowork-task-run-line">{line}</span>
);

function RunRow({ run, coworkId, open, onToggle, withReceipts, onSteps, t }: { run: CoworkRun; coworkId: string; open: boolean; onToggle: () => void; withReceipts: boolean; onSteps?: () => void; t: TranslateFn }) {
    const status = runStatus(run);
    const bodyId = useId();
    const markdown = runMarkdown(run);
    const line = runLine(run, t, markdown);
    const reason = runReason(run, t);
    return (
        <li className="border-t first:border-t-0 border-[var(--border-subtle)]" data-testid="cowork-task-run">
            <button
                type="button"
                aria-expanded={open}
                aria-controls={bodyId}
                onClick={onToggle}
                className={`-mx-2 w-[calc(100%+1rem)] min-h-11 px-2 py-3 grid grid-cols-[minmax(0,1fr)_auto_16px] sm:grid-cols-[110px_120px_minmax(0,1fr)_16px] items-center gap-x-3 gap-y-1 rounded-[var(--radius-md)] text-left text-[14px] leading-5 hover:bg-[var(--item-hover-bg)] ${TINT} ${FOCUS_INSET}`}
            >
                <span className="text-[var(--text-secondary)] tabular-nums">{fullTimestamp(run.startedAt, t)}</span>
                <span className="font-medium text-[var(--text-primary)]" data-status={status}>{taskStatusLabel(status, t)}</span>
                <LineOf line={line} whole={open} />
                <span className="col-start-3 row-start-1 sm:col-start-4"><Chevron open={open} /></span>
            </button>
            <Expand open={open} id={bodyId} className="pb-3.5 flex flex-col gap-2 text-[14px] leading-5 text-[var(--text-primary)]">
                {reason !== line && reason !== markdown.trim() && <span className="whitespace-pre-wrap break-words" data-testid="cowork-task-run-detail">{reason}</span>}
                {markdown && <MarkdownRenderer content={markdown} className="min-w-0 break-words" />}
                {markdown && withReceipts && <ResultActions markdown={markdown} t={t} />}
                {withReceipts && open && run.planId && <RunSteps coworkId={coworkId} runId={run.id} t={t} />}
                {open && run.planId && runFailed(run) && onSteps && <button type="button" className={BTN_LINK} onClick={onSteps}>
                    {t('cowork_task.trace.review', 'Review and test the steps')}
                </button>}
                <TechnicalDetails text={run.error} t={t} more={withReceipts && open ? <Receipt coworkId={coworkId} runId={run.id} t={t} /> : undefined} />
            </Expand>
        </li>
    );
}

interface CoworkTaskRunsProps {
    initialRunId?: string;
    coworkId: string;
    runs: CoworkRun[];
    /** Present only for the owner's full history; shared or single-result views stay within their response. */
    total?: number;
    /** Read each run's receipt when opened: only for the owner's own task. */
    withReceipts: boolean;
    /** What the list is called where it is shown; left out where the page's own heading says it. */
    heading?: string;
    onSteps?: () => void;
    t: TranslateFn;
}

/** Keep the server offset separate from displayed rows: overlapping pages or a running row still advance it. */
function useEarlierRuns(coworkId: string, first: CoworkRun[], total?: number) {
    const boundary = JSON.stringify([coworkId, first.length, first.at(-1)?.id]);
    const [page, setPage] = useState<{ boundary: string; rows: CoworkRun[]; next: number; total: number }>();
    const older = page?.boundary === boundary ? page : undefined;
    const offset = older?.next ?? first.length;
    const available = total !== undefined && offset < (older?.total ?? total);
    const query = useMutation({ mutationFn: () => listCoworkRuns(coworkId, {offset, limit: 25}) });
    const rows = older?.rows ?? [];
    const load = async () => {
        try {
            const response = await query.mutateAsync();
            setPage({boundary, rows: [...rows, ...response.runs], next: offset + response.runs.length, total: response.runs.length ? response.total : offset});
            return true;
        } catch {
            return false;
        }
    };
    const seen = new Set(first.map(run => run.id));
    const runs = [...first, ...rows.filter(run => {
        if (seen.has(run.id)) return false;
        seen.add(run.id);
        return true;
    })];
    return {runs, available, load, pending: query.isPending, failed: query.isError};
}

export default function CoworkTaskRuns({ coworkId, runs, total, withReceipts, heading, onSteps, initialRunId, t }: CoworkTaskRunsProps) {
    const [open, setOpen] = useState<string | null>(initialRunId ?? null);
    const [limit, setLimit] = useState(SHOWN);
    const earlier = useEarlierRuns(coworkId, runs, total);
    const done = earlier.runs.filter((r) => r.status !== 'running');
    const showMore = async () => {
        if (limit + SHOWN > done.length && earlier.available && !await earlier.load()) return;
        setLimit(n => n + SHOWN);
    };
    return (
        <div className="flex flex-col gap-1" data-testid="cowork-task-runs">
            {heading && <span className={LABEL}>{heading}</span>}
            {runs.length > 0 && done.length === 0 && <p role="status">{t('cowork_task.runs.in_progress', 'The current run is still in progress.')}</p>}
            {runs.length === 0 && <p className="text-[14px] text-[var(--text-secondary)]">{t('cowork_task.runs.none', 'It has not run yet.')}</p>}
            <ul className="list-none m-0 p-0">
                {done.slice(0, limit).map((run) => (
                    <RunRow key={run.id} run={run} coworkId={coworkId} open={open === run.id} onToggle={() => setOpen((o) => (o === run.id ? null : run.id))} withReceipts={withReceipts} onSteps={onSteps} t={t} />
                ))}
            </ul>
            {earlier.failed && <p role="alert">{t('cowork_task.runs.load_failed', 'I couldn’t load the runs for this assignment.')}</p>}
            {(done.length > limit || earlier.available) && <button type="button" className={BTN_LINK + ' self-start'} disabled={earlier.pending} onClick={() => { void showMore(); }}>{earlier.pending ? t('cowork_pages.loading', 'Loading…') : t('cowork_task.runs.more', 'Show earlier runs')}</button>}
        </div>
    );
}
