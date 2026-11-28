import type { ReactNode } from 'react';
import RailTooltip from './RailTooltip';
import type { NavItem, NavRowItem } from './sidebarNav';
import { ACCENT_BAR, ROW, ROW_ACTIVE, ROW_IDLE, SECTION_LBL } from './sidebarTokens';
import type { FlyoutPosition } from './useSidebarFlyouts';

    /* ── Nav row: plain icon + label. Rows with a `flyout` open a floating
       panel beside the sidebar (the marketing header's mega-menu, turned
       sideways) on hover or click instead of navigating; on phones the same
       row falls back to its onClick. Collapsed sidebar keeps the icon-only
       power bar. `compact` is the footer's Studio entry: a small labelled
       button beside the account, whose panel opens beside it and grows
       upwards from the bottom of the window. ──

       data-testid comes from `key`, never from `label` (NAV-20). It used to be
       slugified from the TRANSLATED label, which made the selector a function
       of the install's UI language: the moment
       server/migrations/add-nl-approvals-translations.js sets sidebar.approvals
       to 'Goedkeuringen', nav-approvals is nav-goedkeuringen in the DOM and
       every test looking for it fails on a Dutch install — not eventually, but
       today. In English the two forms are byte-identical for all nine rows
       (new-chat/'New Chat', cowork/'Cowork', approvals/'Approvals',
       search/'Search', agents/'Agents', studio/'Studio', apps/'Apps',
       forms/'Forms', notebooks/'Notebooks'), so no existing selector moves —
       the key form is simply the one that survives translation. It also matches
       data-tour and FlyoutRow, which were already key-based. ── */

interface NavRowProps {
    item: NavRowItem;
    isOpen: boolean;
    isMobile: boolean;
    flyout: FlyoutPosition | null;
    openFlyout: (key: string, anchor: HTMLElement) => void;
    hoverFlyout: (key: string, anchor: HTMLElement, point?: { x: number; y: number }) => void;
    closeFlyout: () => void;
    scheduleFlyoutClose: (key: string) => void;
    renderFlyoutRow: (item: NavItem) => ReactNode;
    /** A small labelled button (the footer's Studio entry) instead of a full-width row. */
    compact?: boolean;
}

const COMPACT = 'group relative inline-flex items-center gap-1.5 h-[var(--ui-height-control-sm)] px-2 rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] text-[length:var(--ui-text-sm)] font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ui-focus)]';
const COMPACT_ACTIVE = 'bg-[var(--ui-bg-selected)] text-[var(--ui-text)]';
const COMPACT_IDLE = 'text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-subtle)] hover:text-[var(--ui-text)]';

/** Where the panel sits: level with its row, or (compact, in the footer) on the bottom edge of the window. */
function panelEdge(flyout: FlyoutPosition, compact: boolean): { top: number } | { bottom: number } {
    if (compact) return { bottom: 8 };
    const viewport = typeof window !== 'undefined' ? window.innerHeight : 800;
    return { top: Math.max(8, Math.min(flyout.top, viewport - 360)) };
}

const NavRow = ({
    item, isOpen, isMobile,
    flyout, openFlyout, hoverFlyout, closeFlyout, scheduleFlyoutClose,
    renderFlyoutRow, compact = false,
}: NavRowProps) => {
        const { key, label, icon: Icon, onClick: onClickOrNull, active, kbd, badge, flyout: flyoutDef } = item;
        const onClick = onClickOrNull ?? undefined;
        if (!isOpen) {
            return (
                <button
                    key={key}
                    type="button"
                    onClick={onClick}
                    className={`group relative flex items-center justify-center w-10 h-10 rounded-[var(--ui-radius-md)] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)] ${active ? 'bg-[var(--ui-bg-selected)] text-[var(--ui-text)]' : 'text-[var(--ui-text-muted)] hover:bg-[var(--ui-bg-subtle)] hover:text-[var(--ui-text)]'}`}
                    aria-label={label}
                    aria-current={active ? 'page' : undefined}
                    data-testid={`nav-${key}`}
                    data-tour={`nav-${key}`}
                >
                    {active && <span aria-hidden="true" className="absolute -left-2 top-2 bottom-2 w-[3px] rounded-r-full bg-[var(--ui-accent)]" />}
                    <Icon className="w-5 h-5" strokeWidth={active ? 2 : 1.75} />
                    {typeof badge === 'number' && badge > 0 && (
                        <span aria-hidden="true" className="absolute top-1 right-1 min-w-[16px] h-4 px-1 rounded-full text-[length:var(--ui-text-xs)] leading-4 font-semibold tabular-nums bg-[var(--ui-accent-soft)] text-[var(--ui-accent-ink)]">{badge}</span>
                    )}
                    <RailTooltip label={typeof badge === 'number' && badge > 0 ? `${label} (${badge})` : label} />
                </button>
            );
        }
        const hasFlyout = !!flyoutDef && !isMobile;
        const flyoutOpen = hasFlyout && flyout?.key === key;
        const row = (
            <button
                key={key}
                type="button"
                onClick={hasFlyout
                    ? (e) => (flyoutOpen ? closeFlyout() : openFlyout(key, e.currentTarget))
                    : onClick}
                className={compact ? `${COMPACT} ${active ? COMPACT_ACTIVE : COMPACT_IDLE}` : `group ${ROW} ${active ? ROW_ACTIVE : ROW_IDLE}`}
                aria-label={typeof badge === 'number' && badge > 0 ? `${label} (${badge})` : label}
                aria-current={active ? 'page' : undefined}
                aria-expanded={hasFlyout ? flyoutOpen : undefined}
                aria-haspopup={hasFlyout ? 'true' : undefined}
                data-testid={`nav-${key}`}
                data-tour={`nav-${key}`}
            >
                {active && !compact && <div aria-hidden="true" className={ACCENT_BAR} />}
                {compact
                    ? <><Icon className="w-4 h-4 shrink-0" strokeWidth={active ? 2 : 1.75} /><span className="whitespace-nowrap">{label}</span></>
                    : (
                        <>
                            <Icon className={`size-[18px] shrink-0 ${active ? 'text-[var(--ui-text)]' : 'text-[var(--ui-text-muted)]'}`} strokeWidth={active ? 2 : 1.75} />
                            <span className={`min-w-0 flex-1 truncate text-[length:var(--ui-text-sm)] ${active ? 'font-semibold text-[var(--ui-text)]' : 'text-[var(--ui-text-muted)] group-hover:text-[var(--ui-text)]'}`}>{label}</span>
                        </>
                    )}
                {kbd && <kbd className="ml-auto inline-flex items-center px-1.5 py-0.5 rounded-[var(--ui-radius-sm)] bg-[var(--ui-bg-subtle)] border border-[var(--ui-border)] font-sans text-[length:var(--ui-text-xs)] font-medium text-[var(--ui-text-muted)]">{kbd}</kbd>}
                {typeof badge === 'number' && badge > 0 && (
                    <span aria-hidden="true" className="ml-auto min-w-[20px] text-center text-[length:var(--ui-text-xs)] font-semibold px-1.5 py-0.5 rounded-full tabular-nums bg-[var(--ui-accent-soft)] text-[var(--ui-accent-ink)]">
                        {badge}
                    </span>
                )}
            </button>
        );
        if (!hasFlyout) return row;
        return (
            <div
                key={key}
                className={compact ? 'relative flex' : 'relative'}
                data-flyout-owner={key}
                onMouseEnter={(e) => {
                    const btn = e.currentTarget.querySelector('button');
                    if (btn) hoverFlyout(key, btn, { x: e.clientX, y: e.clientY });
                }}
                onMouseLeave={() => scheduleFlyoutClose(key)}
            >
                {row}
                {flyoutOpen && flyout && (
                    <div
                        className="fixed z-50 w-72 rounded-2xl border overflow-hidden"
                        style={{
                            ...panelEdge(flyout, compact),
                            left: flyout.left,
                            borderColor: 'var(--border-default)',
                            boxShadow: 'var(--shadow-popover, 0 20px 60px rgba(15,23,42,0.18))',
                            animation: 'sidebarMenuIn .18s cubic-bezier(0.16, 1, 0.3, 1)',
                        }}
                        data-surface="opaque"
                        data-testid={`flyout-${key}`}
                    >
                        <div className="p-1.5 max-h-[70vh] overflow-y-auto custom-scrollbar">
                            {/* A grouped panel (Studio; Apps for someone with
                                apps and forms) renders a heading per group; a
                                flat one is one list, no headings. */}
                            {flyoutDef.groups
                                ? flyoutDef.groups.map((group, i) => (
                                    <div key={group.key} className={i > 0 ? 'mt-1' : undefined} data-testid={`flyout-group-${group.key}`}>
                                        <div className={`px-2.5 pt-1.5 pb-1 ${SECTION_LBL}`}>{group.label}</div>
                                        {group.children.map(renderFlyoutRow)}
                                    </div>
                                ))
                                : flyoutDef.children.map(renderFlyoutRow)}
                        </div>
                    </div>
                )}
            </div>
        );
};

export default NavRow;
