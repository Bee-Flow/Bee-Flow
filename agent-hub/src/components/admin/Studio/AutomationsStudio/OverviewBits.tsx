import { CheckCircle2, ChevronRight, CircleAlert, Clock3, FilePenLine, MoreVertical, Pause, PencilLine, Play } from 'lucide-react';
import React, { useCallback, useRef, useState } from 'react';
import ContextMenu from './ContextMenu';
import { allowedActions, buildAutomationMenuItems } from './automationMenuItems';
import { useLocaleFormat } from '@/hooks/useLocaleFormat';
import { automationStatusParts } from './automationStatus';
import { cardStatusOf } from './cardStatus';
import { draftTestOf, libraryRunTimeOf, libraryStatusOf, statusLabelOf, triggerTextOf, type AutomationRecord } from './overviewModel';
import { TONE_CLASSES, toneLabelOf, triggerGlyphKeyOf, triggerToneOf } from './triggerTone';
import { displayAutomationTitle } from '@/components/automation/libraryText';
import { TRIGGER_ICONS } from '@/components/automation/Builder/flow/triggerIcons';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { STATUS_TOKENS, statusLabel, tokenFor } from '@/components/shared/statusTokens';
import type { AutomationRowProps } from './AutomationRow';
import type { Point } from '../map/studioMap.types';

/**
 * The pieces every view of "All automations" shares — the trigger tile, the
 * state badge, the last-run line and the kebab menu — so a card, a list row
 * and a board tile describe an automation in one vocabulary.
 */

export const titleOf = (a: AutomationRecord, t: TranslateFn) => displayAutomationTitle(a.title, t);

const TILE_SIZE = {
    sm: { box: 'h-5 w-5 rounded-md', icon: 12 },
    md: { box: 'h-7 w-7 rounded-md', icon: 13 },
    lg: { box: 'h-9 w-9 rounded-lg', icon: 16 },
} as const;

/**
 * The anchor of a row or card: the trigger's glyph on a calm tint of its
 * tone. It keeps its colour whatever the state — the state has its own badge
 * — so the same kind of automation looks the same in every lane.
 */
export function TriggerTile({ automation, size = 'md' }: { automation: AutomationRecord; size?: keyof typeof TILE_SIZE }) {
    const { t } = useTranslation();
    const tone = triggerToneOf(automation);
    const Icon = TRIGGER_ICONS[triggerGlyphKeyOf(automation)];
    const { box, icon } = TILE_SIZE[size];
    // "Schedule: Every day at 09:00"; no prefix where the text already says it ("Started by hand").
    const text = triggerTextOf(automation, t);
    const kindName = toneLabelOf(tone, t);
    const label = text.toLowerCase().includes(kindName.toLowerCase()) ? text : `${kindName}: ${text}`;
    return (
        <span
            role="img"
            aria-label={label}
            title={label}
            data-testid="overview-trigger-tile"
            data-tone={tone}
            className={`inline-flex ${box} items-center justify-center shrink-0 ${TONE_CLASSES[tone].tile}`}
        >
            <Icon size={icon} aria-hidden="true" />
        </span>
    );
}

/** The same status marks are used on cards, filters and board lanes. */
export function StateMark({ state, size = 14 }: { state: string; size?: number }) {
    if (state === 'live') return <span aria-hidden="true" className="mx-0.5 h-2 w-2 rounded-full bg-[var(--success)]" />;
    if (state === 'paused') return <Pause aria-hidden="true" size={size} />;
    if (state === 'pending') return <FilePenLine aria-hidden="true" size={size} className="text-[var(--warning-ink)]" />;
    if (state === 'draft') return <PencilLine aria-hidden="true" size={size} />;
    if (state === 'waiting') return <Clock3 aria-hidden="true" size={size} className="text-[var(--warning-ink)]" />;
    if (state === 'failing') return <CircleAlert aria-hidden="true" size={size} className="text-[var(--error-ink)]" />;
    if (state === 'running') return <Play aria-hidden="true" size={size} className="text-[var(--info-ink)]" />;
    return null;
}

/**
 * Live / Paused / Draft, each with its own shape as well as its colour: Live
 * a filled green pill with a dot, Paused a grey pill with a pause glyph, Draft
 * an outlined pill with a pencil. Only Live gets colour; the other two are
 * calm on purpose, so a column of cards shows what is ON at a glance.
 */
export function StatusBadge({ automation }: { automation: AutomationRecord | null }) {
    const { t } = useTranslation();
    const { lifecycle } = cardStatusOf(automation);
    const base = 'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium leading-4 shrink-0';
    let look: string;
    if (lifecycle === 'live') {
        look = 'bg-[color-mix(in_srgb,var(--success)_10%,transparent)] text-[var(--success-ink)]';
    } else if (lifecycle === 'paused') {
        look = 'bg-[var(--bg-tertiary)] text-[var(--text-secondary)]';
    } else {
        look = 'border border-[var(--border-default)] text-[var(--text-secondary)]';
    }
    const pending = automation?.pendingChanges
        ? automationStatusParts(automation, t).find(part => part.tone === 'pending')?.text
        : null;
    return (
        <span className={`${base} ${look}`} title={pending || undefined} data-testid="overview-lifecycle" data-status={lifecycle}>
            <StateMark state={lifecycle} size={11} />
            {statusLabelOf(lifecycle, t)}
            {pending && <FilePenLine size={13} className="text-[var(--warning-ink)]" role="img" aria-label={pending} />}
        </span>
    );
}

/**
 * What the last run did, and when. A failure and a run in progress get a
 * badge; a success is a small check beside the time (the green "Finished"
 * pill next to a green "Live" pill was the same word twice); "Never ran" is
 * only said where it is news — never on a draft.
 */
function OutcomeBit({ automation, liveRunning, when }: { automation: AutomationRecord; liveRunning: boolean; when?: string | null }) {
    const { t } = useTranslation();
    const { outcome } = cardStatusOf(automation, liveRunning);
    const time = when ? <span className="text-xs text-[var(--text-secondary)] truncate tabular-nums" title={when}>{when}</span> : null;
    if (outcome === null) return time;
    if (outcome === 'never') {
        return <span className="text-xs text-[var(--text-secondary)]" data-testid="overview-outcome" data-outcome="never">{t('studio_misc.overview.never_ran', 'Never ran')}</span>;
    }
    if (outcome === 'ok') {
        const tok = STATUS_TOKENS.success;
        return (
            <span className="inline-flex items-center gap-1 min-w-0" data-testid="overview-outcome" data-outcome="ok">
                <CheckCircle2 size={14} aria-hidden="true" className={`shrink-0 ${tok.solid}`} />
                <span className={when ? 'sr-only' : 'text-xs'}>{statusLabel(t, tok)}</span>
                {time}
            </span>
        );
    }
    const tok = outcome === 'running' ? STATUS_TOKENS.running : tokenFor(libraryStatusOf(automation));
    const Icon = tok.icon;
    const badge = outcome === 'running' ? 'bg-[var(--type-ai)]/10 text-[var(--info-ink)]' : tok.badge;
    return (
        <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 min-w-0" data-testid="overview-outcome" data-outcome={outcome}>
            <span className={`inline-flex items-center gap-1 min-w-0 max-w-full text-xs px-1.5 py-0.5 rounded-md font-semibold ${badge}`}>
                <Icon className={`shrink-0 w-3 h-3 ${outcome === 'running' || tok.spin ? 'animate-spin' : ''}`} aria-hidden="true" />
                <span className="text-left leading-4 [overflow-wrap:anywhere]">{statusLabel(t, tok)}</span>
            </span>
            {outcome !== 'running' && time && (
                <span className="inline-flex min-w-0 @max-[20rem]/card:sr-only">{time}</span>
            )}
        </span>
    );
}

/** Tests never count as production activity. A failed or paused test
 * keeps its mode and version visible alongside the recorded outcome. */
function HistoryDetail({ automation, liveRunning, when }: { automation: AutomationRecord; liveRunning: boolean; when: string }) {
    const { t } = useTranslation();
    const test = liveRunning ? null : draftTestOf(automation);
    if (test) {
        const kind = test.mode === 'dry_run'
            ? t('automation_library.simulated', 'Dry run')
            : t('automation_library.live_test', 'Live test');
        return (
            <span className="inline-flex flex-col items-start text-xs gap-0.5 min-w-0">
                <span className="font-medium text-[var(--text-primary)]">{kind} · v{test.version}</span>
                <OutcomeBit automation={automation} liveRunning={false} when={when} />
            </span>
        );
    }
    if (!liveRunning && automation.myRole === 'run') {
        return <span className="text-xs">{t('runs.scope_mine', 'My runs')}</span>;
    }
    if (cardStatusOf(automation, liveRunning).outcome === null) {
        return <span className="text-xs">{t('automation_library.no_live_runs', 'No live runs')}</span>;
    }
    return <OutcomeBit automation={automation} liveRunning={liveRunning} when={when} />;
}

/** A scheduled date must never stand in for the time of a past run. */
export function RunHistory({ automation, liveRunning, onOpenRuns, showEmpty = false }: {
    showEmpty?: boolean;
    automation: AutomationRecord;
    liveRunning: boolean;
    onOpenRuns?: () => unknown;
}) {
    const { t } = useTranslation();
    const format = useLocaleFormat();
    const { outcome } = cardStatusOf(automation, liveRunning);
    if (!outcome && !showEmpty && automation.myRole !== 'run') return null;
    const time = libraryRunTimeOf(automation);
    const when = outcome && outcome !== 'running' && outcome !== 'never' ? format.relative(time) : '';
    const status = <HistoryDetail automation={automation} liveRunning={liveRunning} when={when} />;
    if (!onOpenRuns || (!showEmpty && outcome === 'never')) return status;
    const label = t('automation_library.view_runs', 'View runs for {title}', { title: titleOf(automation, t) });
    return (
        <button
            type="button"
            data-overview-action="runs"
            onClick={onOpenRuns}
            title={when ? `${label} · ${format.dateTime(time)}` : label}
            className="relative -mx-1.5 px-1.5 flex min-h-9 min-w-0 items-center gap-0.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]"
        >
            <span className="sr-only">{label} </span>
            {status}
            <ChevronRight className="shrink-0" size={14} aria-hidden="true" />
        </button>
    );
}

/** The kebab + its menu — one per row/card/tile, opened on click or right-click. */
export function useRowMenu(props: AutomationRowProps | null | undefined, isAutomation = true) {
    const { t } = useTranslation();
    const [pos, setPos] = useState<Point | 'anchor' | null>(null);
    const anchorRef = useRef<HTMLButtonElement>(null);
    const close = useCallback(() => setPos(null), []);
    const actions = allowedActions(props, isAutomation);
    const label = t('studio_misc.overview.more_options', 'More options');
    // Only the open menu needs its icons, labels and item handlers.
    const hasMenu = Object.values(actions).some(action => typeof action === 'function');
    const items = pos ? buildAutomationMenuItems({ isAutomation, isActive: !!props?.automation.isActive, ...actions, t }) : [];
    const onContextMenu = (e: React.MouseEvent) => {
        if (!hasMenu) return;
        e.preventDefault();
        setPos(e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : 'anchor');
    };
    const menu = pos && (
        <ContextMenu position={pos} anchorRef={anchorRef} items={items} onClose={close} label={label} />
    );
    const kebab = hasMenu && (
        <button
            ref={anchorRef}
            type="button"
            onClick={(event) => { event.stopPropagation(); setPos(pos ? null : 'anchor'); }}
            title={label}
            aria-label={label}
            aria-haspopup="menu"
            aria-expanded={!!pos}
            className="relative shrink-0 inline-flex size-9 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] aria-expanded:bg-[var(--bg-tertiary)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)] transition"
        >
            <MoreVertical size={17} aria-hidden="true" />
        </button>
    );
    return { onContextMenu, kebab, menu, actions };
}
