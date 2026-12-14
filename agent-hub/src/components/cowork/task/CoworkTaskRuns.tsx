/**
 * The runs of an opened task ("Runs" under History, ./CoworkTaskHistory.tsx; "Earlier runs" of a task someone shared,
 * ./CoworkTaskShared.tsx): one row per run with when, its status word and one plain line. Opened, why it went that way
 * in plain words, its full result and its receipt, with "Signature
 * checked" once the receipt is signed and the chain of receipts holds.
 *
 * A run's raw error is shown only under "Technical details" in its opened row, never in a line a person reads.
 */
import { useId, useRef, useState, type ReactNode } from 'react';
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
import RunTimeline from './RunTimeline';
import { mailAdvice, type MailAdvice } from './mailAdvice';
import { useCoworkRunTrace } from '@/api/queries/coworkPlan';
import { elapsed, problemStepId } from './traceModel';
import { ArrowRight, CircleAlert, Clock3, Timer } from 'lucide-react';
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

function RunStamp({ run, index, jump, t }: { run: CoworkRun; index: number; jump: () => void; t: TranslateFn }) {
    const duration = elapsed(run.durationMs);
    return <div className="cowork-run-stamp">
        <span><Clock3 size={15} aria-hidden="true" />{fullTimestamp(run.startedAt, t)}</span>
        {duration && <span><Timer size={15} aria-hidden="true" />{duration}</span>}
        {index >= 0 && <button type="button" className="cowork-run-jump" onClick={jump}>
            {t('cowork_task.trace.jump', 'Go to step {number}', { number: index + 1 })}
        </button>}
    </div>;
}

function OriginalMessage({ line, t }: { line: string; t: TranslateFn }) {
    return <details className="cowork-run-original">
        <summary>{t('cowork_task.trace.model_report', 'Original AI message')}</summary>
        <p>{line}</p>
    </details>;
}

function ReviewSteps({ run, onSteps, t }: { run: CoworkRun; onSteps?: () => void; t: TranslateFn }) {
    if (!run.planId || !onSteps || !runFailed(run)) return null;
    return <button type="button" className={`cowork-run-review ${BTN_LINK}`} onClick={onSteps}>
        {t('cowork_task.trace.review', 'Review and test the steps')}<ArrowRight size={15} aria-hidden="true" />
    </button>;
}

/** The latest failed run stays open. Recovery never depends on scrolling through the full trace. */
export function FailedRun({ coworkId, run, children, onSteps, t }: { coworkId: string; run: CoworkRun; children: ReactNode; onSteps?: () => void; t: TranslateFn }) {
    const trace = useCoworkRunTrace(coworkId, run.planId ? run.id : '');
    const advice = mailAdvice(run, trace.data, t);
    const problem = useRef<HTMLLIElement>(null);
    const steps = trace.data?.recorded && trace.data.runId === run.id ? trace.data.steps : [];
    const failed = problemStepId(run, steps);
    const index = steps.findIndex(step => step.id === failed);
    const jump = () => {
        problem.current?.focus({ preventScroll: true });
        problem.current?.scrollIntoView?.({ block: 'center' });
    };
    const line = run.plain?.trim() || runLine(run, t);
    return <article className="cowork-run-report" data-testid="cowork-task-run" data-plan={!!run.planId}>
        <div className="cowork-run-summary">
            <RunStamp run={run} index={index} jump={jump} t={t} />
            <div className="cowork-run-diagnosis">
                <h3><CircleAlert aria-hidden="true" size={19} />{advice?.title ?? problemTitle(run, t)}</h3>
                <p data-testid="cowork-task-run-line">{advice?.detail ?? line}</p>
                {advice && <OriginalMessage line={line} t={t} />}
            </div>
            {children}
            <ReviewSteps run={run} onSteps={onSteps} t={t} />
            <TechnicalDetails text={run.error} t={t} more={<Receipt coworkId={coworkId} runId={run.id} t={t} />} />
        </div>
        {run.planId && <RunTimeline run={run} trace={trace} problemRef={problem} t={t} />}
    </article>;
}

function problemTitle(run: CoworkRun, t: TranslateFn): string {
    if (run.outcome?.kind === 'ai_failed') return t('cowork_task.trace.ai_failed', 'Bee couldn’t complete the AI step');
    if (run.outcome?.kind === 'incomplete') return t('cowork_task.trace.missing_input', 'A step was missing input');
    return t('cowork_task.trace.run_failed', 'This run failed');
}

/** What came of it in one line; whole once its row is open. */
const LineOf = ({ line, whole }: { line: string; whole: boolean }) => (
    <span className="cowork-run-line" data-whole={whole} data-testid="cowork-task-run-line">{line}</span>
);

function RunReason({ run, advice, line, markdown, t }: { run: CoworkRun; advice?: MailAdvice; line: string; markdown: string; t: TranslateFn }) {
    const reason = runReason(run, t);
    if (advice) return <><p className="m-0">{advice.detail}</p><OriginalMessage line={reason} t={t} /></>;
    if (reason === line || reason === markdown.trim()) return null;
    return <span className="whitespace-pre-wrap break-words" data-testid="cowork-task-run-detail">{reason}</span>;
}

function RunRow({ run, coworkId, open, onToggle, withReceipts, onSteps, t }: { run: CoworkRun; coworkId: string; open: boolean; onToggle: () => void; withReceipts: boolean; onSteps?: () => void; t: TranslateFn }) {
    const status = runStatus(run);
    const bodyId = useId();
    const markdown = runMarkdown(run);
    const ownsTrace = withReceipts && !!run.planId;
    const trace = useCoworkRunTrace(coworkId, ownsTrace ? run.id : '', open);
    const advice = mailAdvice(run, trace.data, t);
    const line = advice?.title ?? runLine(run, t, markdown);
    return (
        <li className="cowork-run-entry" data-testid="cowork-task-run" data-open={open}>
            <button
                type="button"
                aria-expanded={open}
                aria-controls={bodyId}
                onClick={onToggle}
                className={`cowork-run-button ${TINT} ${FOCUS_INSET}`}
            >
                <span className="cowork-run-when">{fullTimestamp(run.startedAt, t)}</span>
                <span className="cowork-run-badge" data-status={status}>{taskStatusLabel(status, t)}</span>
                <LineOf line={line} whole={open} />
                <span className="cowork-run-chevron"><Chevron open={open} /></span>
            </button>
            <Expand open={open} id={bodyId} className="cowork-run-body flex flex-col gap-3 text-[14px] leading-5 text-[var(--text-primary)]">
                <RunReason run={run} advice={advice} line={line} markdown={markdown} t={t} />
                {markdown && <MarkdownRenderer content={markdown} className="min-w-0 break-words" />}
                {markdown && withReceipts && <ResultActions markdown={markdown} t={t} />}
                {ownsTrace && open && <RunTimeline run={run} trace={trace} t={t} />}
                {open && <ReviewSteps run={run} onSteps={onSteps} t={t} />}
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
        <div className="cowork-runs" data-testid="cowork-task-runs">
            {heading && <span className={LABEL}>{heading}</span>}
            {runs.length > 0 && done.length === 0 && <p role="status">{t('cowork_task.runs.in_progress', 'The current run is still in progress.')}</p>}
            {runs.length === 0 && <p className="text-[14px] text-[var(--text-secondary)]">{t('cowork_task.runs.none', 'It has not run yet.')}</p>}
            <ul className="cowork-run-list">
                {done.slice(0, limit).map((run) => (
                    <RunRow key={run.id} run={run} coworkId={coworkId} open={open === run.id} onToggle={() => setOpen((o) => (o === run.id ? null : run.id))} withReceipts={withReceipts} onSteps={onSteps} t={t} />
                ))}
            </ul>
            {earlier.failed && <p role="alert">{t('cowork_task.runs.load_failed', 'I couldn’t load the runs for this assignment.')}</p>}
            {(done.length > limit || earlier.available) && <button type="button" className={BTN_LINK + ' self-start'} disabled={earlier.pending} onClick={() => { void showMore(); }}>{earlier.pending ? t('cowork_pages.loading', 'Loading…') : t('cowork_task.runs.more', 'Show earlier runs')}</button>}
        </div>
    );
}
