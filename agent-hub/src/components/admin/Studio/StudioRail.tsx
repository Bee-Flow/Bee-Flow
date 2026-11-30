import { Lock, PanelLeftClose, Search, ShieldCheck } from 'lucide-react';
import { isMac, modKeyLabel } from '@/utils/platform';
import type { LucideIcon } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { groupStudioApps, studioLockHint } from './studioApps';
import { studioSectionLabel } from './studioNav';
import { STUDIO_START } from './studioStart';
import type { StudioAppDescriptor } from './studioRegistry';
import type { RuntimeDescriptor } from '@/moduleRuntime/registry';
import { countFor } from '@/hooks/useStudioCounts';
import type { StudioCounts } from '@/hooks/useStudioCounts';
import { useTranslation } from '@/hooks/useTranslation';
import { kindColorVar } from '../../shared/kindColors';

/**
 * StudioRail — the 260px panel (as wide as the sidebar's, so switching does not resize) that REPLACES the workspace sidebar's panel on
 * /app/studio* (Bee Flow Builder redesign, Track H1).
 *
 * Rendered by Sidebar.jsx, not by AuthedApp: AuthedApp does not mount the
 * sidebar at all (AgentHub does), so the swap lives at the one place that
 * already knows both the current page and whether it is below the mobile
 * breakpoint. Sidebar hands over the sections it has already resolved — the
 * same resolveStudioNav output the Studio flyout renders from — so the rail
 * and the flyout cannot answer the gate question differently.
 *
 * It speaks the menu's own dialect (GUI review 2026-11-30): the same width and
 * tone, no line at its edge, rows of 14 px with the selected one on a fill,
 * group names in sentence case, Search as a row. It used to lift its active
 * row as a raised card, because every other menu drew a 3px accent bar that
 * would have sat against the rail's border; no menu draws that bar any more,
 * so the one deviation is gone.
 *
 *   LOCKED ROWS keep FlyoutRow's contract verbatim, because it is the part
 *   that is easy to get wrong: aria-disabled rather than `disabled` (a
 *   disabled button takes no focus and shows no title tooltip in Firefox, so
 *   the hint the row exists to deliver would reach nobody), a visible hint
 *   line under the label, and no navigation.
 *
 * COUNTS ARE ABSENT UNTIL KNOWN. `countFor` returns undefined for a key the
 * server left out — a kind this caller may not see — and for every key before
 * the first poll answers. A row that shows 0 because it does not know yet is
 * a claim it cannot support.
 */

/** The 24px ink tile: a flat-top hexagon in the primary ink. */
function StudioMark() {
    return (
        <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" className="flex-shrink-0">
            <polygon points="12,2 21,7 21,17 12,22 3,17 3,7" fill="var(--text-primary)" />
            <polygon points="12,7 16.5,9.5 16.5,14.5 12,17 7.5,14.5 7.5,9.5" fill="var(--bg-secondary)" />
        </svg>
    );
}

/**
 * The right-hand end of a row: a lock, a count, or nothing.
 *
 * "Nothing" is the important branch. `countFor` answers undefined both before
 * the first poll lands and for every key the server omitted, and a row that
 * fills that silence with a 0 is making a claim it cannot support.
 */
function RailRowMeta({ locked, count, testId }: { locked?: boolean; count?: number; testId: string }) {
    if (locked) {
        return <Lock className="w-3.5 h-3.5 flex-shrink-0 mt-1 text-[var(--text-tertiary)]" strokeWidth={1.75} aria-hidden="true" data-testid={`${testId}-lock`} />;
    }
    if (typeof count !== 'number' || !Number.isFinite(count)) return null;
    return (
        <span className="flex-shrink-0 mt-0.5 text-[length:var(--ui-text-xs)] leading-5 tabular-nums text-[var(--ui-text-subtle)]" data-testid={`${testId}-count`}>
            {count}
        </span>
    );
}

interface RailRowProps {
    label: string;
    Icon?: LucideIcon;
    iconColor?: string;
    count?: number;
    locked?: boolean;
    lockHint?: string;
    active?: boolean;
    onClick?: () => void;
    testId: string;
    tourId?: string;
}

/** A section as resolveStudioNav hands it over: the registry row plus its lock. */
type RailSection = (StudioAppDescriptor | RuntimeDescriptor) & {
    locked?: string | null;
    runtime?: boolean;
};

/** The account footer is the sidebar's: its props arrive here unchanged. */

interface StudioRailProps {
    sections?: readonly RailSection[];
    studioCounts?: StudioCounts | null;
    activeSection?: string | null;
    onNavigate: (page: string) => void;
    currentPage?: string;
    canBrowseApprovals?: boolean;
    pendingApprovalCount?: number;
    showStart?: boolean;
    /** Shuts this panel, leaving the icon rail (shell/sidebar/ShellRail) beside it. */
    onCollapse?: (() => void) | null;
    /** Opens the one search (the hub's overlay, shell/SearchOverlay.tsx), the same as Ctrl+K everywhere else. */
    onOpenSearch?: (() => void) | null;
}

/** One rail row. Same behaviour contract as FlyoutRow, different active skin. */
function RailRow({ label, Icon, iconColor, count, locked, lockHint, active, onClick, testId, tourId }: RailRowProps) {
    return (
        <button
            type="button"
            onClick={locked ? () => {} : onClick}
            title={locked ? (lockHint || undefined) : undefined}
            aria-current={active ? 'page' : undefined}
            aria-disabled={locked ? 'true' : undefined}
            data-testid={testId}
            data-tour={tourId}
            data-locked={locked ? 'true' : undefined}
            className={`w-full flex items-start gap-2.5 px-2.5 py-[7px] rounded-[var(--ui-radius-md)] text-left transition-colors duration-[var(--ui-motion-fast)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ui-focus)] ${
                active ? 'bg-[var(--ui-bg-selected)]' : 'hover:bg-[var(--ui-bg-hover)]'
            } ${locked ? 'opacity-60 cursor-not-allowed' : ''}`}
        >
            {Icon && (
                <Icon
                    className="size-[18px] flex-shrink-0 mt-px"
                    style={iconColor ? { color: iconColor } : undefined}
                    strokeWidth={1.75}
                />
            )}
            <span className="flex-1 min-w-0">
                <span className={`block text-[length:var(--ui-text-md)] leading-5 ${active ? 'font-medium' : ''} text-[var(--ui-text)]`}>
                    {label}
                </span>
                {locked && lockHint && (
                    <span className="block text-[11.5px] leading-snug mt-0.5 text-[var(--text-tertiary)]" data-testid={`${testId}-lock-hint`}>
                        {lockHint}
                    </span>
                )}
            </span>
            <RailRowMeta locked={locked} count={count} testId={testId} />
        </button>
    );
}

export default function StudioRail({
    sections = [],
    studioCounts = null,
    activeSection = null,
    onNavigate,
    // The account, the bell and the Chat · Apps · Studio switch are on the icon rail beside this panel.
    // Approvals is not a Studio SECTION (it is `hiddenFromNav`, and deciding is
    // a member act) — so it never arrives in `sections`. It travels as its own
    // pair of props from the same sidebar state the top-level row reads.
    canBrowseApprovals = false, pendingApprovalCount = 0,
    // The Start row: a builder's dashboard. Someone who has Studio for the
    // sections their role opens (not a builder) gets just those sections.
    showStart = true,
    onCollapse = null,
    onOpenSearch = null,
}: StudioRailProps) {
    const { t, locale } = useTranslation();
    // Read inside the key handler without rebinding it on every render.
    const openSearchRef = useRef(onOpenSearch);
    useEffect(() => { openSearchRef.current = onOpenSearch; }, [onOpenSearch]);

    /* ⌘K — bound in the CAPTURE phase, and it stops the event there.
       Two other window listeners already claim this chord: the hub's global
       conversation search (AgentHub/useAgentHubData.js) and the embedded
       builder's quick switcher (automation/index.jsx), both on the bubble
       phase — so on /app/studio/automations one keystroke used to open two
       things at once. A capture listener on window is the first node in the
       path, so stopping propagation there means that while the rail is
       mounted ⌘K opens exactly ONE thing.

       WHICH one is the part that took a second pass. Taking the chord
       unconditionally made the builder's quick switcher unreachable on
       /app/studio/automations, and Studio's search does not list what is
       inside an open automation — so the chord stopped answering the question
       of the person standing there. A surface that owns the chord for its
       own content says so with `data-quick-open-owner`; while one is on
       screen the rail keeps its hands off entirely (no preventDefault, no
       stopPropagation) and the owner's own bubble-phase listener runs. The
       rail's search is not lost: it is a visible row on the rail itself. */
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
            if (String(e.key || '').toLowerCase() !== 'k') return;
            // Checked per keystroke, not once on mount: the builder mounts and
            // unmounts underneath a rail that never re-renders for it.
            if (typeof document !== 'undefined' && document.querySelector('[data-quick-open-owner]')) return;
            e.preventDefault();
            e.stopPropagation();
            if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
            openSearchRef.current?.();
        };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, []);

    return (
        <div
            className="h-full w-[260px] flex flex-col flex-shrink-0 bg-[var(--ui-bg-app)]"
            data-testid="studio-rail"
            data-surface="subtle"
            data-static
        >
            {/* ── Brand row ── */}
            <div className="flex items-center gap-2 px-3 h-14 flex-shrink-0">
                <StudioMark />
                <span
                    className="flex-1 min-w-0 truncate text-[length:var(--ui-text-lg)] font-semibold tracking-[-0.01em] text-[var(--ui-text)]"
                    // The tour's 'nav-studio' anchor lives on the sidebar's
                    // Studio row — which is not rendered here. Carrying it on
                    // the rail's brand row keeps the lesson pointing at
                    // something real on /app/studio instead of silently
                    // falling back to a centred card.
                    data-tour="nav-studio"
                >
                    {t('studio.sidebar_link', 'Studio')}
                </span>
                {onCollapse && (
                    <button type="button" onClick={onCollapse} aria-label={t('shell.collapse', 'Collapse the sidebar')} title={t('shell.collapse', 'Collapse the sidebar')} aria-expanded
                        className="grid size-9 place-items-center rounded-[var(--ui-radius-md)] text-[var(--ui-text-subtle)] hover:text-[var(--ui-text)] hover:bg-[var(--ui-bg-hover)] transition-colors"
                        data-testid="toggle-sidebar">
                        <PanelLeftClose className="size-5" strokeWidth={1.75} aria-hidden="true" />
                    </button>
                )}
            </div>

            {/* ── Search: a row like the others, as in the Chat menu ── */}
            <div className="px-2 pb-2 flex-shrink-0">
                <button
                    type="button"
                    onClick={() => onOpenSearch?.()}
                    className="w-full flex items-center gap-2.5 px-2.5 h-[34px] rounded-[var(--ui-radius-md)] text-left hover:bg-[var(--ui-bg-hover)] transition-colors duration-[var(--ui-motion-fast)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ui-focus)]"
                    data-testid="studio-rail-search"
                >
                    <Search className="size-[18px] flex-shrink-0 text-[var(--ui-text-muted)]" strokeWidth={1.75} />
                    <span className="flex-1 min-w-0 truncate text-[length:var(--ui-text-md)] text-[var(--ui-text)]">
                        {t('studio.rail.search', 'Search…')}
                    </span>
                    <kbd className="flex-shrink-0 text-[length:var(--ui-text-xs)] text-[var(--ui-text-subtle)] font-sans">{isMac() ? `${modKeyLabel()}K` : `${modKeyLabel()}+K`}</kbd>
                </button>
            </div>

            {/* ── Sections ──
                A row is its NAME and nothing else. No descriptions here,
                unlike the sidebar's flyout: that panel is a 288px menu you
                visit, this is a 264px column you live in, and ten two-line
                rows would push the last group below the fold on a laptop. A
                locked row's hint is the one exception — a lock nobody can
                read is just a closed door.

                The name itself comes from studioNav.studioSectionLabel, the
                one place that knows a runtime module carries a locale-aware
                label() where a built-in carries an i18n key. This file used
                to answer that question itself, which is how the rail and the
                flyout could end up calling one section two things. */}
            <nav aria-label={t('studio_misc.rail.nav', 'Studio navigation')} data-testid="studio-rail-nav" className="flex-1 min-h-0 overflow-y-auto custom-scrollbar px-2 pb-2 flex flex-col gap-0.5">
                {showStart && (
                    <RailRow
                        label={t(STUDIO_START.labelKey, STUDIO_START.labelFallback)}
                        Icon={STUDIO_START.Icon}
                        iconColor="var(--text-secondary)"
                        active={activeSection === STUDIO_START.id}
                        onClick={() => onNavigate?.(`studio/${STUDIO_START.urlSegment}`)}
                        testId={`rail-${STUDIO_START.id}`}
                    />
                )}
                {groupStudioApps(sections).map(({ category, apps }) => (
                    <div key={category.id} className="mt-3">
                        <div className="px-2.5 pb-1 text-[length:var(--ui-text-xs)] font-medium text-[var(--ui-text-subtle)]" data-testid="rail-group-label">
                            {t(category.labelKey, category.labelFallback)}
                        </div>
                        <div className="flex flex-col gap-0.5">
                            {apps.map((app) => (
                                <RailRow
                                    key={app.id}
                                    label={studioSectionLabel(app, t, locale)}
                                    Icon={app.Icon}
                                    // A runtime module has no kind and gets the neutral ink.
                                    iconColor={app.kind ? kindColorVar(app.kind) : 'var(--text-secondary)'}
                                    // A runtime module never falls back to its id: one whose
                                    // id happens to equal a first-party key would wear that
                                    // number.
                                    count={app.runtime ? countFor(studioCounts, app.countKey) : countFor(studioCounts, app.countKey || app.id)}
                                    locked={!!app.locked}
                                    lockHint={app.locked ? studioLockHint(app.locked, t) : undefined}
                                    active={activeSection === app.id}
                                    onClick={() => onNavigate?.(`studio/${app.urlSegment}`)}
                                    testId={`rail-${app.id}`}
                                />
                            ))}
                        </div>
                    </div>
                ))}

                {/* ── Approvals ──
                    Its own block, under the groups and above the footer,
                    because it is not one of them: every row above builds
                    something, this one decides something, and deciding is a
                    member act rather than a builder one.

                    It has to be HERE at all because the rail REPLACES the
                    sidebar on /app/studio*, and the sidebar's top-level
                    Approvals row is the only entrance there is — the Studio
                    panel stopped listing it. Without this block a builder who
                    walked into Studio lost both the way in and the pending
                    badge until they left again, which is exactly the wrong
                    moment to hide a queue somebody is waiting on.

                    Shown whenever the org can browse approvals, not only while
                    something is pending: the decided ones are a record people
                    go looking for. The BADGE is the opposite — it appears only
                    when something is actually waiting, so an empty queue says
                    nothing rather than "0". */}
                {canBrowseApprovals && (
                    <div className="mt-3 pt-1">
                        <RailRow
                            label={t('sidebar.approvals', 'Approvals')}
                            Icon={ShieldCheck}
                            iconColor="var(--text-secondary)"
                            count={pendingApprovalCount > 0 ? pendingApprovalCount : undefined}
                            active={activeSection === 'approvals'}
                            onClick={() => onNavigate?.('studio/approvals')}
                            testId="rail-approvals"
                        />
                    </div>
                )}
            </nav>

        </div>
    );
}
