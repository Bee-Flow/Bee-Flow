import React, { useCallback, useRef, useState } from 'react';
import { MoreHorizontal, RotateCcw, Ban, Check, X, ExternalLink, Copy, Eye, Link2, Loader2 } from 'lucide-react';
import { statusLabel, tokenFor } from '@/components/shared/statusTokens';
import { RunStatusIcon, DryRunBadge } from '../AutomationsStudio/RunStatusBits';
import ContextMenu from '../AutomationsStudio/ContextMenu';
import { formatRelative, formatDuration, absoluteTime } from '../AutomationsStudio/historyUtils';
import type useAutomationApi from '@/hooks/useAutomationApi';
import { useTranslation } from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { howStartedText, runStatusOf, stepBars, stepsText } from '@/components/automation/Builder/runs/runOutcome';
import { StepBars } from '@/components/automation/Builder/runs/RunStatusIcon';
import { runPhase } from '@/components/automation/Builder/runs/runPhase';
import { enteredTriggerLabel, runTitle } from './runLanguage';
import { runLogSentence, sentenceTooltip } from './runLogSentence';
import { retriedRunId, type RetryResult } from '@/api/queries/automation/runs';
import type { RunLogRow } from './runLogSentence';
import { messageOf } from '@/utils/caughtError';
import { offersFullRetry } from '@/components/automation/Builder/runs/retryPrompt';
import { mayStartRun, runStartRefusal } from '@/api/queries/automation/runAccess';
import { useRunClipboard } from './useRunClipboard';
import { isRunningRun, isWaitingRun, stopDiscards } from './runStop';

/**
 * The log's columns by the list's OWN width (@container/runlog, set by
 * ExecutionsTable), never the viewport. Header and rows use the same three
 * templates, and every cell that a stage hides is display:none there, so the
 * visible cells always match the template.
 *
 *   under 76rem (laptops)  Outcome · What ran, with what happened under it · Started · ⋯
 *   from 76rem             Outcome · What ran · What happened · Started · Took · ⋯
 *   from 100rem            ... plus Steps (where it stopped) and Started by
 */
export const RUN_LOG_GRID = [
    'grid items-center gap-x-3',
    'grid-cols-[minmax(4rem,24%)_minmax(0,1fr)_2.25rem]',
    '@[28rem]/runlog:grid-cols-[minmax(6rem,20%)_minmax(0,1fr)_5rem_2.25rem]',
    '@[42rem]/runlog:grid-cols-[minmax(7rem,9rem)_minmax(0,1fr)_6rem_2.25rem]',
    '@[76rem]/runlog:grid-cols-[minmax(7rem,9rem)_minmax(12rem,1fr)_minmax(16rem,2fr)_6.5rem_4.5rem_2.25rem]',
    '@[100rem]/runlog:grid-cols-[minmax(7rem,9rem)_minmax(14rem,1fr)_minmax(18rem,2fr)_8rem_6.5rem_4.5rem_10rem_2.25rem]',
].join(' ');
/** Cells shown from the middle stage on. */
export const FROM_WIDE = 'hidden @[76rem]/runlog:block';
/** Cells shown only at the widest stage. */
export const FROM_WIDEST = 'hidden @[100rem]/runlog:block';

type AutomationApi = ReturnType<typeof useAutomationApi>;

interface ExecutionRowProps {
    run: RunLogRow;
    confirmRetry: (row: RunLogRow) => Promise<boolean>;
    isGlobal: boolean;
    api: AutomationApi;
    patchRow: (runId: string, patch: Record<string, unknown>) => void;
    refresh: () => void;
    canOpen?: boolean;
    onOpen: () => void;
    onOpenChild?: (id: string) => void;
    onOpenEditor?: ((automationId: string) => void) | null;
}

const TONE_CLS = {
    error: 'text-[var(--error-ink)]',
    warn: 'text-[var(--warning-ink)]',
    neutral: 'text-[var(--text-secondary)]',
} as const;

/** "manually by Mark", as a cell: first letter up. */
function startedByText(t: TranslateFn, run: RunLogRow): string {
    const s = howStartedText(t, run);
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : '';
}

/** "22m ago" and "9.4s"; a dash for what is not known (yet). */
function whenText(run: RunLogRow, running: boolean) {
    return {
        started: run.startedAt ? formatRelative(run.startedAt) : '—',
        took: formatDuration(run.durationMs) || (running ? '…' : '—'),
    };
}

type MenuItem = { label: string; icon: React.ReactNode; onClick: () => void; danger?: boolean };

/** "Discard this test run" for a waiting test, else "Stop it". */
function stopLabel(t: TranslateFn, run: RunLogRow): string {
    if (stopDiscards(run)) return t('automations.runs.discard_test_run', 'Discard this test run');
    return t('studio_misc.runrow.stop', 'Stop it');
}

function offersRetry(run: RunLogRow) {
    return run.status === 'error' && !!run.automationId && offersFullRetry(run) && mayStartRun(run);
}

/** The ⋯ menu of one row, and the state of the action it started. */
function useRowActions({ run, api, confirmRetry, patchRow, refresh, onOpen, onOpenEditor, onOpenChild }: ExecutionRowProps) {
    const { t } = useTranslation();
    const [pending, setPending] = useState(false);
    const { copyRun, manualCopy } = useRunClipboard();
    const [actionError, setActionError] = useState<string | null>(null);

    const act = async (fn: () => Promise<unknown>, optimistic?: Record<string, unknown>) => {
        if (pending) return;
        setPending(true);
        setActionError(null);
        if (optimistic) patchRow(run.id, optimistic);
        try {
            const result = await fn();
            if (!optimistic) {
                const childId = retriedRunId(result as RetryResult | null);
                if (childId && childId !== liveId) onOpenChild?.(childId);
            }
        } catch (e) {
            // Swallowing left the button silently resetting: say what failed.
            setActionError(runStartRefusal(t, e) || t('studio_misc.runrow.couldnt', 'Couldn\'t do that: {message}', { message: messageOf(e, t('studio_misc.runrow.unknown_error', 'unknown error')) }));
        } finally { setPending(false); refresh(); }
    };

    // awaiting_confirm is a RUN-level gate and routes to /runs/:id/approve;
    // approve-step answers a step-level awaiting_approval.
    const isAwaitStep = run.status === 'awaiting_approval';
    const isAwaitRun = run.status === 'awaiting_confirm' && run.canConfirm !== false;
    const running = isRunningRun(run);
    // A run paused on a form page or an approval has nothing executing, but it
    // can be stopped all the same: the server closes it without an answer.
    const waiting = isWaitingRun(run);
    // One row can stand for a whole journey (a form that paused, was answered
    // and continued in another run). The status shown is that last leg's, so
    // the actions that ACT on the status address it too.
    const liveId = run.journeyRunId || run.id;
    const automationId = run.automationId || '';
    const items: Array<MenuItem | false | ''> = [
        // Left out, like every action the reader may not take, when the server says they may not start a run.
        offersRetry(run) && { label: t('studio_misc.runrow.run_again', 'Run it again'), icon: <RotateCcw size={14} />, onClick: async () => { if (await confirmRetry(run)) await act(() => api.retryRun(automationId, run.id)); } },
        (running || waiting) && run.canAct !== false && { label: stopLabel(t, run), icon: <Ban size={14} />, onClick: () => act(() => api.cancelRun(liveId), { status: 'cancelled' }), danger: true },
        isAwaitRun && { label: t('studio_misc.runrow.approve', 'Approve'), icon: <Check size={14} />, onClick: () => act(() => api.approveRun(liveId, 'approve')) },
        // A STEP rejection needs a reason (server-enforced), so the menu routes
        // to the run view's decision panel. A RUN-level first-run rejection is
        // one word, decided here in one click, meaning the same as in the run
        // view's bar: this run is closed and the confirm gate stays on.
        isAwaitRun && { label: t('studio_misc.runrow.reject', 'Reject'), icon: <X size={14} />, onClick: () => act(() => api.approveRun(liveId, 'reject'), { status: 'cancelled' }), danger: true },
        isAwaitStep && { label: t('studio_misc.runrow.review_decide', 'Review & decide'), icon: <Eye size={14} />, onClick: onOpen },
        !isAwaitStep && { label: t('studio_misc.runrow.open_run', 'Open this run'), icon: <Eye size={14} />, onClick: onOpen },
        { label: t('studio_misc.runrow.copy_link', 'Copy a link to this run'), icon: <Link2 size={14} />, onClick: () => copyRun(run.id, 'link') },
        automationId && run.canOpenEditor !== false && { label: t('studio_misc.runrow.open_editor', 'Open in editor'), icon: <ExternalLink size={14} />, onClick: () => onOpenEditor?.(automationId) },
        { label: t('studio_misc.runrow.copy_id', 'Copy run id'), icon: <Copy size={14} />, onClick: () => copyRun(run.id, 'id') },
    ];
    return { menuItems: items.filter((i): i is MenuItem => !!i), pending, actionError, manualCopy };
}

/** Outcome: the dot reads the row's own token, one answer for "running". */
function OutcomeCell({ run, running }: { run: RunLogRow; running: boolean }) {
    const { t } = useTranslation();
    const token = tokenFor(runStatusOf(run));
    return (
        <span className="inline-flex items-center gap-1.5 min-w-0">
            {running ? <span className={`w-1.5 h-1.5 rounded-full bg-current animate-pulse flex-shrink-0 ${token.solid}`} /> : null}
            <RunStatusIcon status={runStatusOf(run)} size={14} />
            <span className={`text-xs font-medium truncate ${token.solid}`}>{statusLabel(t, token)}</span>
        </span>
    );
}

/**
 * What ran: the title (global) or the run's own name (scoped). On a laptop
 * the sentence (`children`) sits under it, so both get the row's width.
 */
function WhatRanCell({ run, isGlobal, children }: { run: RunLogRow; isGlobal: boolean; children: React.ReactNode }) {
    const { t } = useTranslation();
    // "dry-run" is a claim that nothing was sent: a live test did send, and is a test.
    const { isDry, isTest } = runPhase(run);
    return (
        <span className="min-w-0 flex flex-col gap-0.5">
            <span className="min-w-0 flex items-center gap-2 @max-[32rem]/runlog:flex-wrap">
                <span className="text-sm text-[var(--text-primary)] truncate">
                    {isGlobal ? (run.automationTitle || t('studio_misc.runrow.untitled', 'Untitled')) : runTitle(run, undefined, t)}
                </span>
                {isDry && <DryRunBadge />}
                {isTest && !isDry && (
                    <span className="px-1.5 rounded-full bg-[var(--bg-tertiary)] text-xs font-medium flex-shrink-0" data-testid="run-test-chip">
                        {t('runs.tab.test_chip', 'test')}
                    </span>
                )}
                {run.automationKind === 'block' && <span className="text-[9px] uppercase tracking-wide px-1.5 py-0.5 rounded-full bg-[var(--bg-tertiary)] text-[var(--text-secondary)] flex-shrink-0">{t('studio_misc.runrow.step_badge', 'Step')}</span>}
                {run.automationCoworkOwned && <span data-testid="run-cowork-chip" className="text-[9px] uppercase tracking-wide px-1.5 py-0.5 rounded-full bg-[var(--bg-tertiary)] text-[var(--text-secondary)] flex-shrink-0">{t('automation_cowork_owned.run_badge', 'Cowork')}</span>}
            </span>
            {children}
        </span>
    );
}

/**
 * The ⋯ button. Absent, not disabled, on a row this caller does not own:
 * every item is a route that 403s for anyone but the owner. The empty span
 * keeps the grid intact.
 */
function ActionsCell({ items, pending }: { items: MenuItem[]; pending: boolean }) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const anchorRef = useRef<HTMLButtonElement>(null);
    const close = useCallback(() => setOpen(false), []);
    const label = t('studio_misc.runrow.actions', 'Actions');
    return (
        <>
            <button
                type="button"
                ref={anchorRef}
                data-testid="execution-row-actions"
                onClick={() => setOpen(value => !value)}
                aria-haspopup="menu"
                aria-expanded={open}
                className="absolute right-4 top-1/2 -translate-y-1/2 size-9 flex items-center justify-center rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] aria-expanded:bg-[var(--bg-tertiary)] transition"
                title={label}
            >
                {pending ? <Loader2 size={16} className="animate-spin" /> : <MoreHorizontal size={17} />}
            </button>
            {open && <ContextMenu position="anchor" label={label} anchorRef={anchorRef} items={items} onClose={close} />}
        </>
    );
}

function ExecutionRowImpl(props: ExecutionRowProps) {
    const { run, isGlobal, canOpen = true, onOpen } = props;
    const Row = canOpen ? 'button' : 'div';
    const { menuItems, pending, actionError, manualCopy } = useRowActions(props);
    const { t } = useTranslation();
    const running = run.status === 'running' || run.status === 'queued';
    const sentence = runLogSentence(t, run);
    const sentenceTip = sentenceTooltip(t, sentence);
    const toneCls = TONE_CLS[sentence.tone];
    const steps = stepsText(t, run);
    const entered = enteredTriggerLabel(run);
    const when = whenText(run, running);

    return (
        <>
            <div className="relative">
                <Row
                    type={canOpen ? 'button' : undefined}
                    data-testid="execution-row"
                    data-can-open={canOpen ? 'true' : 'false'}
                    onClick={canOpen ? onOpen : undefined}
                    className={`${RUN_LOG_GRID} w-full text-left px-4 py-2.5 border-b border-[var(--border-default)] transition ${canOpen ? 'hover:bg-[var(--bg-tertiary)]/50' : 'cursor-default'}`}
                >
                    <OutcomeCell run={run} running={running} />
                    <WhatRanCell run={run} isGlobal={isGlobal}>
                        <span className={`@[76rem]/runlog:hidden text-xs truncate ${toneCls}`} title={sentenceTip}>{sentence.text}</span>
                        <span className="@[28rem]/runlog:hidden text-xs text-[var(--text-secondary)] truncate" title={absoluteTime(run.startedAt)}>{when.started}</span>
                    </WhatRanCell>

                    {/* What happened: the plain sentence; a raw server message only in the hover. */}
                    <span className={`${FROM_WIDE} text-xs truncate ${toneCls}`} title={sentenceTip}>{sentence.text}</span>

                    {/* Steps: one bar per step, where it stopped. */}
                    <span className={`${FROM_WIDEST} min-w-0 overflow-hidden`} title={steps || undefined}>
                        <StepBars statuses={stepBars(run)} />
                    </span>

                    {/* Started: relative on screen, the real clock time in the hover. */}
                    <span className="hidden @[28rem]/runlog:block text-xs text-[var(--text-secondary)] truncate" title={absoluteTime(run.startedAt)}>
                        {when.started}
                    </span>

                    <span className={`${FROM_WIDE} text-xs text-[var(--text-secondary)] tabular-nums truncate`}>
                        {when.took}
                    </span>

                    {/* Started by, and for an automation with several triggers WHICH entry point. */}
                    <span className={`${FROM_WIDEST} text-xs text-[var(--text-tertiary)] truncate`} title={[startedByText(t, run), entered || ''].filter(Boolean).join(' · ')}>
                        {startedByText(t, run)}
                        {entered && <span className="text-[var(--text-secondary)]"> · {entered}</span>}
                    </span>
                </Row>
                {canOpen && <ActionsCell items={menuItems} pending={pending} />}
            </div>
            {manualCopy}
            {actionError && (
                <div role="alert" className="px-4 py-2 text-xs text-[var(--error-ink)]">{actionError}</div>
            )}
        </>
    );
}

// Memoized so a live SSE tick that patches ONE row's `run` doesn't re-render
// every accumulated row. The function props only ever act on this row's own
// run, so the comparator keys on the data props and ignores them.
const ExecutionRow = React.memo(ExecutionRowImpl, (prev, next) =>
    prev.run === next.run
    && prev.isGlobal === next.isGlobal
    && prev.api === next.api
    && prev.patchRow === next.patchRow
    // A row that changes from openable to not has to re-render, or a scope
    // switch would leave a colleague's row clickable.
    && prev.canOpen === next.canOpen,
);

export default ExecutionRow;
