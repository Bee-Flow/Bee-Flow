import { CircleAlert, CircleCheck, Crosshair, LoaderCircle, MessageCircle, Square } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatElapsed } from '@/components/shared/builder/formatElapsed';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { plainLine } from '../chat/conversationCopy';
import { progressLabel } from '../chat/activitySummary';
import { useBuildCue } from './BuildCueContext';
import type { BuildCueValue } from './BuildCueContext';
import { useEditorChrome } from './EditorChromeContext';

interface BuildBannerProps {
    following?: boolean;
    onFollow?: (() => void) | null;
    screen?: { id?: string; name?: string } | null;
}

const FRAME = 'flex min-w-0 max-w-full flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)] px-3 py-2 text-xs leading-5 text-[var(--text-primary)] shadow-[var(--shadow-popover)]';
const ACTION = 'inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-lg border border-[var(--border-default)] px-2 font-medium hover:bg-[var(--bg-tertiary)] focus-visible:ring-2 focus-visible:ring-[var(--type-ai)]';
const FAREWELL_MS = 4000;

/** The timer is outside the live region so it never interrupts a screen reader. */
function Elapsed({ startedAt }: { startedAt: number }) {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const id = setInterval(() => setNow(Date.now()), 1000);
        return () => clearInterval(id);
    }, []);
    return (
        <span role="timer" aria-live="off" className="shrink-0 tabular-nums text-[var(--text-secondary)]" data-testid="app-build-elapsed">
            {formatElapsed(new Date(startedAt).toISOString(), now)}
        </span>
    );
}

/** Only actual milestones count. The full checklist is already on the canvas. */
function Progress({ cue }: { cue: BuildCueValue }) {
    const { t } = useTranslation();
    if (cue.todos?.length) {
        const done = cue.todos.filter(item => item.done).length;
        return (
            <span className="tabular-nums text-[var(--text-secondary)]" data-testid="app-build-plan">
                {' · '}{t('studio_conversation.canvas_progress', '{done} of {total} done', { done, total: cue.todos.length })}
            </span>
        );
    }
    const step = cue.phaseInfo?.index;
    const total = cue.phaseInfo?.total;
    if (!step || !total || step <= 0 || step > total) return null;
    return (
        <span className="tabular-nums text-[var(--text-secondary)]" data-testid="app-build-phase">
            {' · '}{t('studio_conversation.part', '{step} of {total}', { step, total })}
        </span>
    );
}

/** A stage or the latest completed action. The service and runtime that
 * performed it do not belong on the canvas. */
function stage(cue: BuildCueValue, t: TranslateFn) {
    if (cue.skipped) return plainLine(cue.skipped) || t('studio_conversation.skipped', 'The assistant couldn’t apply part of your request.');
    if (cue.phase === 'checking') return t('studio_conversation.canvas_checking', 'Checking your app…');
    if (cue.phase === 'finishing') return t('studio_conversation.finish', 'Finishing up…');
    if (cue.toolDraft?.name) return progressLabel(cue.toolDraft.name, t);
    return latestAction(cue, t);
}

function latestAction(cue: BuildCueValue, t: TranslateFn) {
    const call = cue.lastCall;
    if (call?.name?.startsWith('app_code_')) return t('studio_conversation.canvas_updating', 'Updating the app…');
    const title = plainLine(call?.title);
    const detail = plainLine(call?.detail);
    if (title) return detail ? title + ' · ' + detail : title;
    return plainLine(cue.phaseInfo?.label) || t('studio_conversation.canvas_active', 'Assistant at work');
}

function LiveStatus({ cue, screen }: { cue: BuildCueValue; screen: BuildBannerProps['screen'] }) {
    const { t } = useTranslation();
    const verb = stage(cue, t);
    const name = plainLine(screen?.name);
    const location = name && !verb.includes(name) ? t('app_studio.builder.banner.on_screen', 'on {screen}', { screen: name }) : '';
    return (
        <div role="status" aria-atomic="true" className="flex min-w-0 items-center gap-2">
            {cue.skipped
                ? <CircleAlert aria-hidden size={15} className="shrink-0 text-[var(--ui-warning)]" />
                : <LoaderCircle aria-hidden size={15} className="shrink-0 text-[var(--type-ai)] motion-safe:animate-spin" />}
            <div className="min-w-0 max-w-[48ch] line-clamp-2 wrap-anywhere">
                <span className="font-medium" data-testid="app-build-verb">{verb}</span>
                {location && <span className="text-[var(--text-secondary)]" data-testid="app-build-screen"> · {location}</span>}
                <Progress cue={cue} />
            </div>
        </div>
    );
}

/** Saving a draft, finishing a request and waiting for approval are separate
 * outcomes. A request can end without having modified the app at all. */
function outcomeText(cue: BuildCueValue, t: TranslateFn) {
    const result = cue.outcome;
    if (result?.failed) return result.saved
        ? t('studio_conversation.canvas_failed_saved', 'The assistant couldn’t finish. Your latest draft is saved.')
        : t('studio_conversation.canvas_failed', 'The assistant couldn’t finish this request.');
    if (cue.stopped) return result?.saved
        ? t('studio_conversation.canvas_stopped_saved', 'Stopped · draft saved')
        : t('studio_conversation.canvas_stopped', 'Stopped');
    if (result?.awaitingInput) return t('studio_conversation.canvas_waiting', 'The assistant needs your input.');
    if (result?.needsAttention) return t('studio_conversation.canvas_attention', 'Some changes need your attention.');
    if (result?.saved) return t('studio_conversation.canvas_saved', 'Draft saved');
    if (cue.finalized) return t('studio_conversation.canvas_done', 'Request complete');
    return t('studio_conversation.canvas_result', 'See the assistant for the result.');
}

function ClosingIcon({ warning, decision, stopped }: { warning: boolean; decision: boolean; stopped: boolean }) {
    const Icon = warning ? CircleAlert : decision ? MessageCircle : stopped ? Square : CircleCheck;
    const tone = warning ? 'text-[var(--ui-warning)]' : stopped || decision ? 'text-[var(--text-secondary)]' : 'text-[var(--ui-success)]';
    return <Icon aria-hidden size={15} className={'shrink-0 ' + tone} />;
}

function useShowClosingStatus(at: number | undefined, persistent: boolean) {
    const delay = persistent ? FAREWELL_MS * 2 : FAREWELL_MS;
    const [until] = useState(() => (at ?? Date.now()) + delay);
    const [visible, setVisible] = useState(() => Date.now() < until);
    // Expiring a notification should never remove the focused control.
    const [focused, setFocused] = useState(false);
    useEffect(() => {
        const timer = setTimeout(() => setVisible(false), Math.max(0, until - Date.now()));
        return () => clearTimeout(timer);
    }, [until]);
    return { visible: visible || focused, setFocused };
}

function ClosingStatus({ cue }: { cue: BuildCueValue }) {
    const { t } = useTranslation();
    const chrome = useEditorChrome();
    const result = cue.outcome;
    const warning = result?.failed || result?.needsAttention;
    const decision = !cue.stopped && result?.awaitingInput;
    const { visible, setFocused } = useShowClosingStatus(result?.at, !!(warning || decision));
    if (!visible) return null;
    const open = (warning || decision) && chrome?.hasAssistant !== false ? chrome?.focusAiChat : null;
    return (
        <div className={FRAME} data-testid="app-build-banner" data-phase="ended">
            <div role="status" aria-atomic="true" className="flex min-w-0 items-center gap-2">
                <ClosingIcon warning={!!warning} decision={!!decision} stopped={cue.stopped} />
                <span data-testid="app-build-farewell">{outcomeText(cue, t)}</span>
            </div>
            {open && <button className={ACTION} type="button" onClick={open}
                onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}>
                {t('studio_conversation.canvas_chat', 'Open assistant')}
            </button>}
        </div>
    );
}

/** Studio's canvas follows the screen resolved by the camera. Navigating away
 * leaves the person in control until they explicitly resume following. */
function canResume(cue: BuildCueValue, following: boolean, onFollow: BuildBannerProps['onFollow']) {
    return cue.running && !following && !!onFollow;
}

export default function BuildBanner({ following = true, onFollow = null, screen = null }: BuildBannerProps) {
    const { t } = useTranslation();
    const cue = useBuildCue();
    const assistantVisible = useEditorChrome()?.assistantVisible;
    // The conversation already owns the live region when it is on screen.
    // Keep an explicit way back if the viewer stopped following the build.
    if (!cue || (assistantVisible && !canResume(cue, following, onFollow))) return null;
    if (!cue.running) return <ClosingStatus key={cue.outcome?.at} cue={cue} />;
    return (
        <div className={FRAME} data-testid="app-build-banner" data-phase={cue.phase}>
            <LiveStatus cue={cue} screen={screen} />
            {cue.startedAt && Number.isFinite(cue.startedAt) ? <Elapsed startedAt={cue.startedAt} /> : null}
            {!following && onFollow && (
                <button type="button" onClick={onFollow} data-testid="app-build-follow" className={ACTION}>
                    <Crosshair size={13} aria-hidden />{t('app_studio.builder.banner.follow', 'Follow the build')}
                </button>
            )}
        </div>
    );
}
