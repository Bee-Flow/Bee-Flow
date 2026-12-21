import { AlertCircle, CheckCircle2, ExternalLink, LayoutGrid, Loader2, Stethoscope } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';
import type { ReactNode } from 'react';
import type { TranslateFn, TranslateParams } from '@/hooks/useTranslation';
import type { DryRunIssue } from './dryRunIssues';
import type { Findings, IssueTarget } from './PublishModal.types';
import { GROUPS } from './publishAccessSummary';
import { audienceLabel } from './PublishModal.helpers';
import { BlockerList } from './BlockerList';
import type { PendingPublication } from './header/usePendingPublication';
import { sayMsg } from '../tests/sayMsg';

// The pieces of the Publish modal: its footer, the publication that waits for its check, the
// pre-flight check, the current status and the Nextcloud menu option.

interface PublishTabProps {
    t: TranslateFn;
    blockers: ReactNode;
    status: ReactNode;
    picker: ReactNode;
    showMenu: boolean;
    ncMenu: boolean;
    onNcMenu: (on: boolean) => void;
    /** What the check found (absent for a private draft and a managed app). */
    check: ReactNode;
    /** The dry run on request ("Check this app"). */
    tryIt: ReactNode;
}

/** What goes live, in order: who can open it, the Nextcloud menu, what the check found, and the dry run. */
export function PublishTab({ t, blockers, status, picker, showMenu, ncMenu, onNcMenu, check, tryIt }: PublishTabProps) {
    return (
        <>
            {blockers}
            {status}
            {picker}
            {/*
              * Nextcloud app menu — only meaningful for a published app. The entry's ICON is visible
              * to everyone on the connected Nextcloud (AppAPI's top-menu entries are instance-wide);
              * opening the app still enforces the audience above. The copy says exactly that.
              */}
            {showMenu ? <NcMenuOption t={t} checked={ncMenu} onChange={onNcMenu} /> : null}
            {check}
            {tryIt}
        </>
    );
}

interface PublishFooterProps {
    t: TranslateFn;
    busy: boolean;
    /** "Publish", or "Make private" when the private draft is chosen. */
    primaryLabel: string;
    ready: boolean;
    /** Why the primary button is off, said next to it. */
    reason: string | null;
    onCancel: () => void;
    onApply: () => void;
    /** Under the check's `block` policy: "Publish anyway…" asks a second person. */
    onAnyway?: (() => void) | null;
    /** While a publication waits for its check: only Close. */
    closeOnly?: boolean;
}

/**
 * The reason the button is off (if it is), "Publish anyway…", Cancel, and the primary button as
 * the last thing: one press publishes, and only when the check asks nothing more.
 */
export function PublishFooter({ t, busy, primaryLabel, ready, reason, onCancel, onApply, onAnyway, closeOnly = false }: PublishFooterProps) {
    const reasonId = useId();
    if (closeOnly) {
        return (
            <button type="button" onClick={onCancel} className="rounded-lg bg-white/5 px-4 py-2 text-sm hover:bg-[var(--bg-card-hover)] text-[var(--text-primary)]">
                {t('studio_golive.close', 'Close')}
            </button>
        );
    }
    return (
        <>
            {reason ? <p id={reasonId} className="mr-auto max-w-[22rem] text-xs text-[var(--text-secondary)]" data-testid="publish-reason">{reason}</p> : null}
            {onAnyway ? (
                <button
                    type="button"
                    onClick={onAnyway}
                    disabled={busy}
                    className={`${reason ? '' : 'mr-auto '}rounded-lg px-3 py-2 text-sm hover:bg-[var(--bg-card-hover)] disabled:opacity-50 text-[var(--text-secondary)]`}
                >
                    {t('studio_tests.golive_publish_anyway', 'Publish anyway…')}
                </button>
            ) : null}
            <button
                type="button"
                onClick={onCancel}
                disabled={busy}
                className="rounded-lg bg-white/5 px-4 py-2 text-sm hover:bg-[var(--bg-card-hover)] disabled:opacity-50 text-[var(--text-primary)]"
            >
                {t('app_studio.publish.cancel', 'Cancel')}
            </button>
            <button
                type="button"
                onClick={onApply}
                disabled={busy || !ready}
                aria-describedby={reason ? reasonId : undefined}
                className="inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50 bg-[var(--accent-primary)]"
            >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null}
                {primaryLabel}
            </button>
        </>
    );
}

/**
 * A publication that waits for its check: the check runs, publishing follows by itself, how far the
 * round is; or how it ended. The header keeps saying it when the dialog is closed.
 */
export function PendingPanel({ t, pending }: { t: TranslateFn; pending: PendingPublication }) {
    const { status, round, following } = pending;
    const sentence = status ? sayMsg(t, status.msg, status.text) : t('studio_golive.waiting_running', 'The check runs. The app is published by itself as soon as it is green.');
    if (following) {
        return (
            <div className="rounded-lg border px-3 py-2.5 text-sm border-[var(--border-subtle)] bg-[var(--bg-primary)]" role="status" data-testid="publish-pending-panel">
                <p className="flex items-center gap-2 text-[var(--text-primary)]"><Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />{sentence}</p>
                {round?.total ? (
                    <p className="mt-1 text-xs text-[var(--text-secondary)]">{t('studio_golive.waiting_progress', '{done} of {total} tests done.', { done: round.done, total: round.total })}</p>
                ) : null}
                <p className="mt-1 text-xs text-[var(--text-tertiary)]">{t('studio_golive.waiting_close_hint', 'You can close this window: the editor says when the app is published, or why not.')}</p>
            </div>
        );
    }
    if (!status) return null;
    const Icon = status.state === 'published' ? CheckCircle2 : AlertCircle;
    return (
        <p className="flex items-start gap-2 rounded-lg border px-3 py-2.5 text-sm border-[var(--border-subtle)] bg-[var(--bg-primary)] text-[var(--text-primary)]" role="status" data-testid="publish-pending-end">
            <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{sentence}
        </p>
    );
}

/** A save before publishing that failed: the editor's own sentence, and a way to try again. */
export function NotSavedLine({ t, text, onRetry }: { t: TranslateFn; text: string; onRetry: () => void }) {
    return (
        <div className="flex flex-wrap items-center gap-2 text-sm text-[var(--text-primary)]" role="alert" data-testid="publish-not-saved">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{text}</span>
            <button type="button" onClick={onRetry} className="font-medium text-[var(--accent-primary)] hover:underline">{t('studio_golive.try_again', 'Try again')}</button>
        </div>
    );
}

interface CheckPanelProps {
    t: TranslateFn;
    checking: boolean;
    canCheck: boolean;
    readyToPublish?: boolean;
    onCheck: () => void;
    checkResult: Findings | null;
    revealTarget: (issue: DryRunIssue) => IssueTarget | null;
    onReveal: (target: IssueTarget) => void;
}

/**
 * Try it before anyone else has to. The publish gate only refuses what it can
 * prove statically; this actually runs the app's data reads, so an empty list,
 * a screen that is blank for everyone but the owner, or a save step writing a
 * column that was renamed all surface here rather than in front of a colleague.
 */
export function CheckPanel({ t, checking, canCheck, readyToPublish = true, onCheck, checkResult, revealTarget, onReveal }: CheckPanelProps) {
    return (
    <div
        className="rounded-lg border px-3 py-2.5 border-[var(--border-subtle)] bg-[var(--bg-primary)]"
    >
        <div className="flex items-center gap-2">
            <button
                type="button"
                onClick={onCheck}
                disabled={checking || !canCheck}
                className="inline-flex items-center gap-1.5 rounded-md bg-white/5 px-2.5 py-1.5 text-xs font-medium hover:bg-[var(--bg-card-hover)] disabled:opacity-50 text-[var(--text-primary)]"
            >
                {checking
                    ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    : <Stethoscope className="h-3.5 w-3.5" aria-hidden="true" />}
                {checking
                    ? t('app_studio.publish.checking', 'Checking…')
                    : t('app_studio.publish.check', 'Check this app')}
            </button>
            <span className="text-xs text-[var(--text-tertiary)]">
                {t('app_studio.publish.check_hint', 'Tries the app’s screens and logic without changing anything.')}
            </span>
        </div>

        {checkResult && !checking ? (
            checkResult.errors.length === 0 && checkResult.warnings.length === 0 ? (
                <p className="mt-2 flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    {readyToPublish ? t('app_studio.publish.check_all_good', 'Everything loaded and every step checks out.')
                        : t('studio_visual.screens_checked', 'Screen and action checks passed. Other publishing requirements are still open.')}
                </p>
            ) : (
                <div className="mt-2.5">
                    <BlockerList
                        errors={checkResult.errors}
                        warnings={checkResult.warnings}
                        revealTarget={revealTarget}
                        onReveal={onReveal}
                        context="check"
                    />
                </div>
            )
        ) : null}
    </div>
    );
}

/** Show the app in the connected Nextcloud's app menu (the icon is instance-wide; the audience still decides who can use it). */
function NcMenuOption({ t, checked, onChange }: { t: TranslateFn; checked: boolean; onChange: (on: boolean) => void }) {
    return (
        <label
            className="flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 border-[var(--border-subtle)] bg-[var(--bg-primary)]"
        >
            <input
                type="checkbox"
                checked={checked}
                onChange={(e) => onChange(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent-primary)]"
            />
            <span className="min-w-0">
                <span className="flex items-center gap-1.5 text-sm font-medium text-[var(--text-primary)]">
                    <LayoutGrid className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    {t('app_studio.publish.nc_menu', 'Show in the Nextcloud app menu')}
                </span>
                <span className="mt-0.5 block text-xs text-[var(--text-tertiary)]">
                    {t('app_studio.publish.nc_menu_desc', 'Adds this app to the top bar of your organization’s connected Nextcloud, opening on its own page. The icon shows up after you reload Nextcloud. Everyone on that Nextcloud sees the icon; only the audience you chose above can use the app — others see a notice that it is shared with specific groups.')}
                </span>
            </span>
        </label>
    );
}

export function PublishModalSection({ t, currentAudience, currentGroups, isPublished, publishedAt, liveHref }: { t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams | null) => string; currentAudience: string; currentGroups: string[]; isPublished: boolean; publishedAt: string | null; liveHref: string | null; }) {
    return <div
        className="rounded-lg border px-3 py-2.5 text-xs border-[var(--border-subtle)] bg-[var(--bg-primary)]"
    >
        <div className="flex items-center gap-2 text-[var(--text-secondary)]">
            <span>{t('app_studio.publish.currently', 'Currently:')}</span>
            <strong className="text-[var(--text-primary)]">{audienceLabel(t, currentAudience)}</strong>
            {currentAudience === GROUPS ? (
                <span className="text-[var(--text-tertiary)]">({currentGroups.length})</span>
            ) : null}
        </div>
        {isPublished && publishedAt ? (
            <div className="mt-1 text-[var(--text-tertiary)]">
                {t('app_studio.publish.last_published', 'Last published {when}', { when: publishedAt })}
            </div>
        ) : null}
        {isPublished && liveHref ? (
            <a
                href={liveHref}
                className="mt-1.5 inline-flex items-center gap-1 font-medium hover:underline text-[var(--accent-primary)]"
            >
                {t('app_studio.publish.view_live', 'View live')} <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
        ) : null}
    </div>;
}

/**
 * The list of what the server refused a Publish for. It stands at the top of the dialog and the
 * button at its foot, so it is brought into view when it appears (once per refusal: an attempt
 * clears the list first).
 */
export function RefusedList({ children }: { children: ReactNode }) {
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => { ref.current?.scrollIntoView?.({ block: 'nearest' }); }, []);
    return <div ref={ref} data-testid="publish-refused">{children}</div>;
}
