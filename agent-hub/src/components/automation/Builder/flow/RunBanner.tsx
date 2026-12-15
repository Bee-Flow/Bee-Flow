import { useState } from 'react';
import { Crosshair, ExternalLink, FileText, History, Pause, Play, RotateCcw, ShieldQuestion, Square, X } from 'lucide-react';
import { statusVar } from './nodeTypeColors';
import PreviewSummary from './PreviewSummary';
import { formatElapsed } from './runFocus';
import type { RunFocus } from './runFocus';
import { bannerElapsedEnd, bannerTitle, isParked, type RunPause } from './runPause';
import type { RunIdentity } from './useFailedRunBanner';
import useTranslation from '@/hooks/useTranslation';
import { formatDate } from '@/utils/dateFormatters';

/**
 * The canvas's run banner (CanvasSouthBar): a run in flight, waiting (on a
 * form page or a decision), or failed. A failure names the run it belongs to
 * (`runIdentity`: a test run or a run, with its absolute start time) and can
 * be dismissed (`onDismissRun`).
 *
 * A waiting run says WHOSE wait it is (`runIdentity.pause`, flow/runPause.ts):
 * "Waiting for your decision (test)" with Review & decide, "Waiting for the
 * form" with Open the form, "A visitor is on …" with View run for a real
 * visitor's journey. A waiting TEST can be stopped (a dry run discarded), and
 * one that started on a version the working copy has moved past says so,
 * with a way to restart it on the current one. Its clock stands still at the
 * moment it paused.
 */
interface RunBannerProps {
    runFocus: RunFocus;
    now: number;
    ticking: boolean;
    runIdentity?: RunIdentity | null;
    onDismissRun?: (() => void) | null;
    onShowRun?: (() => void) | null;
    formUrl?: string | null;
    onOpenFormOverlay?: (() => void) | null;
}

const SECONDARY_BUTTON = 'inline-flex items-center justify-center min-h-9 shrink-0 whitespace-nowrap gap-1.5 px-2.5 py-1 rounded-lg border border-[var(--border-default)] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] disabled:opacity-60 disabled:cursor-wait transition';
const PRIMARY_BUTTON = 'inline-flex items-center justify-center min-h-9 shrink-0 whitespace-nowrap gap-1.5 px-2.5 py-1 rounded-lg font-semibold transition hover:opacity-90 disabled:opacity-60 disabled:cursor-wait bg-[var(--accent-primary)] text-[var(--accent-primary-fg)]';

export default function RunBanner({
    runFocus, now, ticking, runIdentity = null, onDismissRun,
    onShowRun, formUrl = null, onOpenFormOverlay = null,
}: RunBannerProps) {
    const parked = isParked(runFocus);
    const pause = runIdentity?.pause ?? null;
    const tone = statusVar(runFocus.state) || 'var(--text-tertiary)';
    return (
        <div
            className="flex flex-col max-w-[56rem] min-w-0 gap-2 pl-4 pr-2.5 py-2.5 rounded-xl border bg-[var(--bg-card)] text-xs text-[var(--text-primary)]"
            style={{ borderColor: `color-mix(in srgb, ${tone} 35%, var(--border-default))`, boxShadow: `inset 3px 0 ${tone}, var(--shadow-popover)` }}
            data-testid="canvas-run-banner"
            data-paused={parked ? '' : undefined}
        >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <BannerSummary focus={runFocus} identity={runIdentity} tone={tone} now={now} ticking={ticking} />
                <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5 empty:hidden">
                    <StepButton focus={runFocus} pause={pause} onShowRun={onShowRun} />
                    <PauseActions runFocus={runFocus} runIdentity={runIdentity} formUrl={formUrl} onOpenFormOverlay={onOpenFormOverlay} />
                    {runFocus.state !== 'running' && <ResultActions runIdentity={runIdentity} onDismissRun={onDismissRun} state={runFocus.state} />}
                </div>
            </div>
            {parked && showVersionNotice(pause) && (
                <VersionBehindNotice runId={runIdentity?.id ?? null} pause={pause} stopping={isStopping(runIdentity)} />
            )}
        </div>
    );
}

function showVersionNotice(pause: RunPause | null): pause is RunPause {
    return !!pause?.isTest && pause.versionBehind;
}

function isStopping(identity: RunIdentity | null) {
    return !!identity?.cancelRequested || !!identity?.pause?.pendingAction;
}

interface BannerSummaryProps {
    focus: RunFocus;
    identity: RunIdentity | null;
    tone: string;
    now: number;
    ticking: boolean;
}

function BannerSummary({ focus, identity, tone, now, ticking }: BannerSummaryProps) {
    const { t } = useTranslation();
    const failed = focus.state === 'error';
    const dryDone = focus.state === 'dry_done' || focus.state === 'partial';
    const pause = identity?.pause;
    const visitorPage = focus.awaitingForm && pause && !pause.isTest;
    const total = Math.max(0, focus.total);
    const done = Math.min(total, Math.max(0, focus.done));
    const title = identity?.replaying ? t('automation_canvas.replaying', 'Replaying test result') : bannerTitle(focus, pause, t);
    return (
        <div className={dryDone ? 'flex-auto min-w-0' : 'flex-1 min-w-[min(100%,16rem)]'}>
            <div className="flex min-w-0 items-center gap-2">
                <RunDot active={focus.state === 'running' && !isParked(focus)} tone={tone} />
                <span className="min-w-0 text-[13px] leading-5 [overflow-wrap:anywhere]">
                    <b data-testid="canvas-run-title" role="status">{title}</b>
                    {focus.label && !visitorPage && <span className="text-[var(--text-primary)] font-medium"> · {focus.label}</span>}
                </span>
                {total > 0 && !dryDone && <ProgressSlots total={total} done={done} failed={failed} tone={tone} />}
            </div>
            <div className="flex flex-wrap items-center gap-x-3 leading-[18px] text-[var(--text-secondary)] tabular-nums">
                <ProgressText state={focus.state} total={total} done={done} identity={identity} />
                {failed && identity && <FailedRunTime identity={identity} />}
                <RunElapsed focus={focus} identity={identity} now={now} ticking={ticking} />
            </div>
        </div>
    );
}

function RunDot({ active, tone }: { active: boolean; tone: string }) {
    return (
        <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
            {active && <span className="absolute inline-flex h-full w-full rounded-full opacity-60 animate-ping motion-reduce:animate-none" style={{ background: tone }} />}
            <span className="relative inline-flex h-2 w-2 rounded-full" style={{ background: tone, boxShadow: `0 0 0 3px color-mix(in srgb, ${tone} 20%, transparent)` }} />
        </span>
    );
}

function ProgressText({ state, total, done, identity }: {
    state: RunFocus['state'];
    total: number;
    done: number;
    identity: RunIdentity | null;
}) {
    const { t } = useTranslation();
    if (state === 'dry_done' && identity?.preview) return <PreviewSummary counts={identity.preview} />;
    if (state === 'partial') return <span>{t('automation_canvas.incomplete_run', 'Some steps were skipped')}</span>;
    if (state === 'dry_done') return <span>{t('automation_canvas.inspect_result', 'Open a step to see its output.')}</span>;
    if (!total) return null;
    if (state !== 'error') return <span>{done}/{total}</span>;
    return (
        <span data-testid="canvas-run-steps-done">
            {total === 1
                ? t('automations.canvas.run_steps_done_one', '{done} of {total} step completed', { done, total })
                : t('automations.canvas.run_steps_done_other', '{done} of {total} steps completed', { done, total })}
        </span>
    );
}

function FailedRunTime({ identity }: { identity: RunIdentity }) {
    const { t, locale } = useTranslation();
    return (
        <span data-testid="canvas-run-identity" title={identity.id || undefined}>
            {identity.kind === 'test' ? t('automations.canvas.run_kind_test', 'Test run') : t('automations.canvas.run_kind_run', 'Run')}
            {identity.startedAt && ` ${formatDate(identity.startedAt, { withTime: true, locale })}`}
        </span>
    );
}

function RunElapsed({ focus, identity, now, ticking }: Omit<BannerSummaryProps, 'tone'>) {
    const start = identity?.startedAt ?? focus.startedAt;
    const end = identity?.replaying ? null : bannerElapsedEnd(focus, now, ticking, identity?.finishedAt);
    const elapsed = start && end != null && end >= Date.parse(start) ? formatElapsed(start, end) : null;
    if (!elapsed) return null;
    return (
        <span data-testid="canvas-run-elapsed">
            {isParked(focus) && <Pause size={10} className="inline -mt-px mr-0.5" aria-hidden="true" />}{elapsed}
        </span>
    );
}

function StepButton({ focus, pause, onShowRun }: {
    focus: RunFocus; pause: RunPause | null; onShowRun: RunBannerProps['onShowRun'];
}) {
    const { t } = useTranslation();
    const { stepId } = focus;
    if (!stepId) return null;
    const review = pause?.onReview;
    if ((focus.state === 'error' || focus.state === 'partial') && review) {
        return (
            <button type="button" onClick={() => review(stepId)} data-testid="canvas-run-open-step" className={PRIMARY_BUTTON}>
                <ExternalLink size={14} aria-hidden="true" /> {t('automation_canvas.open_step', 'Open step')}
            </button>
        );
    }
    if (!onShowRun) return null;
    return (
        <button
            type="button"
            onClick={onShowRun}
            title={t('automations.canvas_south_bar.centre_the_canvas_on_this_step', 'Centre the canvas on this step')}
            className={SECONDARY_BUTTON}
        >
            <Crosshair size={14} aria-hidden="true" /> {t('automations.canvas.run_show', 'Go to step')}
        </button>
    );
}

/** Group large runs into twelve slots, keeping the current or failed step visible. */
function ProgressSlots({ total, done, failed, tone }: { total: number; done: number; failed: boolean; tone: string }) {
    const doneTone = statusVar('success') ?? 'var(--text-tertiary)';
    const slots = Math.min(total, 12);
    const current = Math.min(failed ? slots - 1 : slots, Math.floor(done * slots / total));
    return (
        <span className="flex items-center min-w-0 flex-1 max-w-[9rem] gap-[3px] @max-[32rem]/canvas:hidden" aria-hidden="true" data-testid="canvas-run-progress">
            {Array.from({ length: slots }, (_, i) => {
                const bg = i < current ? doneTone : i === current ? tone : 'var(--bg-tertiary)';
                return <span key={i} className="h-1.5 flex-1 max-w-3.5 rounded-full" style={{ background: bg }} />;
            })}
        </span>
    );
}

interface PauseActionsProps {
    runFocus: RunFocus;
    runIdentity: RunIdentity | null;
    formUrl: string | null;
    onOpenFormOverlay: (() => void) | null;
}

/**
 * What a waiting run offers. Never a dead control: each action is drawn only
 * when the host wired it, and only for the wait it belongs to.
 */
function PauseActions({ runFocus, runIdentity, formUrl, onOpenFormOverlay }: PauseActionsProps) {
    const pause = runIdentity?.pause ?? null;
    const stopping = isStopping(runIdentity);
    if (!isParked(runFocus)) {
        if (runIdentity?.phase !== 'running' || runIdentity.replaying || !pause?.onStop) return null;
        return <StopButton running stopping={stopping} pause={pause} onStop={pause.onStop} />;
    }
    return (
        <>
            {runFocus.awaitingApproval && <ReviewButton stepId={runFocus.stepId} pause={pause} />}
            {runFocus.awaitingForm && <FormActions runIdentity={runIdentity} formUrl={formUrl} onOpenFormOverlay={onOpenFormOverlay} />}
            {pause?.isTest && pause.onStop && <StopButton stopping={stopping} pause={pause} onStop={pause.onStop} />}
        </>
    );
}

/** "Review & decide": the waiting step's drawer, where the decision is made. Not for somebody who cannot decide it. */
function ReviewButton({ stepId, pause }: { stepId: string | null; pause: RunPause | null }) {
    const { t } = useTranslation();
    const review = pause?.onReview;
    if (!stepId || !review || pause.canDecide === false) return null;
    return (
        <button type="button" onClick={() => review(stepId)} data-testid="canvas-run-review" className={PRIMARY_BUTTON}>
            <ShieldQuestion size={12} /> {t('automations.canvas.run_review_decide', 'Review & decide')}
        </button>
    );
}

/**
 * A form wait. The one thing that un-parks a test waiting on a form is the
 * page itself, shown over the canvas (the overlay, attached to this run): the
 * host offers it only for a test run of its own. A visitor's page is theirs;
 * the run is what the owner can look at.
 */
function FormActions({ runIdentity, formUrl, onOpenFormOverlay }: Omit<PauseActionsProps, 'runFocus'>) {
    const { t } = useTranslation();
    const pause = runIdentity?.pause ?? null;
    const runId = runIdentity?.id || null;
    const openRun = pause && !pause.isTest && runId ? runIdentity?.onOpen : null;
    return (
        <>
            {onOpenFormOverlay && (
                <button type="button" onClick={onOpenFormOverlay} data-testid="canvas-run-open-form" className={PRIMARY_BUTTON}>
                    <FileText size={12} /> {t('automations.canvas.open_form', 'Open the form')}
                </button>
            )}
            {formUrl && (
                <a
                    href={formUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="canvas-run-open-form-tab"
                    aria-label={t('automations.canvas.open_form_new_tab', 'Open in a new tab')}
                    title={t('automations.canvas.open_form_new_tab', 'Open in a new tab')}
                    className="inline-flex items-center justify-center size-9 rounded-lg border border-[var(--border-default)] text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)] transition"
                >
                    <ExternalLink size={12} />
                </a>
            )}
            {openRun && runId && (
                <button type="button" onClick={() => openRun(runId)} data-testid="canvas-run-view" className={SECONDARY_BUTTON}>
                    <Play size={14} /> {t('automations.canvas.run_view', 'View run')}
                </button>
            )}
        </>
    );
}

function StopButton({ pause, onStop, stopping, running = false }: {
    pause: RunPause; onStop: () => void; stopping: boolean; running?: boolean;
}) {
    const { t } = useTranslation();
    const label = running ? t('automations.run_progress_banner.stop', 'Stop')
        : pause.isDry ? t('automations.canvas.run_discard', 'Discard')
        : t('automations.canvas.run_stop_test', 'Stop this test');
    return (
        <button type="button" onClick={onStop} disabled={stopping} data-testid="canvas-run-stop" className={SECONDARY_BUTTON}>
            <Square size={11} aria-hidden="true" /> {stopping ? t('automation_canvas.stopping', 'Stopping…') : label}
        </button>
    );
}

/** A failure, or a finished dry run: open its run, or dismiss the notice. */
function ResultActions({ runIdentity, onDismissRun, state }: { runIdentity: RunIdentity | null; onDismissRun: RunBannerProps['onDismissRun']; state: RunFocus['state'] }) {
    const { t } = useTranslation();
    const dismissText = state === 'partial' ? t('automation_canvas.incomplete_dismiss', 'Dismiss warning')
        : state === 'dry_done' ? t('automations.canvas.run_dry_dismiss', 'Dismiss the dry-run notice')
        : t('automations.canvas.run_dismiss', 'Dismiss the failed-run notice');
    const openRunId = runIdentity?.id || null;
    const openRun = runIdentity?.onOpen || null;
    return (
        <>
            {openRunId && openRun && (
                <button type="button" onClick={() => openRun(openRunId)} data-testid="canvas-run-view" className={SECONDARY_BUTTON}>
                    <Play size={14} /> {t('automations.canvas.run_view', 'View run')}
                </button>
            )}
            {onDismissRun && (
                <button
                    type="button"
                    onClick={onDismissRun}
                    data-testid="canvas-run-dismiss"
                    aria-label={dismissText}
                    title={dismissText}
                    className="inline-flex items-center justify-center size-9 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)] transition"
                >
                    <X size={12} />
                </button>
            )}
        </>
    );
}

/**
 * A waiting test of an older version (tests-and-docs F9): what continues is
 * what it started on, not the canvas. Continue keeps it (and hides this for
 * that run); Restart runs the current version again with this run's answers.
 */
function VersionBehindNotice({ runId, pause, stopping }: { runId: string | null; pause: RunPause; stopping: boolean }) {
    const { t } = useTranslation();
    const [keptFor, setKeptFor] = useState<string | null>(null);
    if (runId && keptFor === runId) return null;
    return (
        <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-default)] pt-1.5 text-[var(--text-secondary)]" data-testid="canvas-run-version-behind">
            <History size={12} className="shrink-0" aria-hidden="true" />
            <span className="whitespace-nowrap">{t('automations.canvas.run_version_behind', 'This test started on an older version')}</span>
            <button type="button" disabled={stopping} onClick={() => setKeptFor(runId)} data-testid="canvas-run-keep-version" className={SECONDARY_BUTTON}>
                {t('automations.canvas.run_keep_version', 'Continue on the old version')}
            </button>
            {pause.onRestart && (
                <button type="button" disabled={stopping} onClick={pause.onRestart} data-testid="canvas-run-restart" className={PRIMARY_BUTTON}>
                    <RotateCcw size={12} /> {t('automations.canvas.run_restart_current', 'Restart with the current version')}
                </button>
            )}
        </div>
    );
}

/**
 * A waiting run while the selection or build bar holds the south edge: one
 * small pill beside it, that takes the camera to the waiting step.
 */
export function RunChip({ runFocus, runIdentity = null, onShowRun = null }: { runFocus: RunFocus; runIdentity?: RunIdentity | null; onShowRun?: (() => void) | null }) {
    const { t } = useTranslation();
    const title = bannerTitle(runFocus, runIdentity?.pause ?? null, t);
    return (
        <button
            type="button"
            onClick={onShowRun ?? undefined}
            disabled={!onShowRun}
            title={runFocus.label || undefined}
            data-testid="canvas-run-chip"
            className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-default)] bg-[var(--bg-card)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] [box-shadow:var(--shadow-popover)] hover:text-[var(--text-primary)] disabled:cursor-default transition whitespace-nowrap"
        >
            <Pause size={10} aria-hidden="true" /> {title}
        </button>
    );
}
