// More: the one row of the menu that holds everything that is not used every day. A click opens a panel beside it
// with the places this person has, each with a line that says what it is for and a button that keeps it in the menu.
import { ChevronRight, LayoutGrid, Pin, PinOff, Settings } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { createPortal } from 'react-dom';
import { PAGE_ROUTES } from '@/authedApp/appRoutes';
import { MAIN_ID } from '@/ui/SkipLink';
import { moreGroups, type ActivePlace, type MorePlace, type PinnableId } from '@/authedApp/morePlaces';
import NavLink from '../NavLink';
import RailTooltip from './RailTooltip';
import { RAIL_ITEM, RAIL_ITEM_ACTIVE, RAIL_ITEM_IDLE, ROW, ROW_ACTIVE, ROW_IDLE, SECTION_LBL } from './sidebarTokens';

type Translate = (key: string, fallback?: string) => string;

const PANEL_ID = 'sidebar-more-panel';

export interface MoreMenuProps {
    t: Translate;
    places: readonly MorePlace[];
    pins: readonly PinnableId[];
    onTogglePin: (id: PinnableId) => void;
    onNavigate: (page: string) => void;
    /** More is where you are: a place behind it that is not kept in the menu, or its own page. */
    lit: boolean;
    /** The place on screen, marked in the panel. */
    active: ActivePlace | null;
    /** In the open menu (a row); false on the rail (an icon). */
    isOpen: boolean;
    /** A phone has no room beside the menu: More opens its page. */
    isMobile: boolean;
}

/** Keeps a place in the menu, or takes it out. Shared with the overview page. The parent carries `group`. */
export function PinButton({ t, place, pinned, onToggle, className = '' }: { t: Translate; place: MorePlace; pinned: boolean; onToggle: (id: PinnableId) => void; className?: string }) {
    const label = (pinned ? t('more_menu.unpin', 'Remove {name} from the menu') : t('more_menu.pin', 'Keep {name} in the menu')).replace('{name}', place.label);
    const Icon = pinned ? PinOff : Pin;
    return (
        <button
            type="button"
            onClick={() => onToggle(place.id as PinnableId)}
            aria-label={label}
            title={label}
            data-testid={`more-pin-${place.id}`}
            className={`grid size-7 shrink-0 place-items-center rounded-[var(--ui-radius-sm)] text-[var(--ui-text-subtle)] hover:bg-[var(--ui-bg-hover)] hover:text-[var(--ui-text)] focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)] pointer-coarse:opacity-100 ${pinned ? '' : 'opacity-0 group-hover:opacity-100 group-has-[:focus-visible]:opacity-100'} ${className}`}
        >
            <Icon className="size-4" strokeWidth={1.75} aria-hidden="true" />
        </button>
    );
}

interface MoreLineProps {
    t: Translate;
    place: MorePlace;
    active: boolean;
    pinned: boolean;
    onTogglePin: (id: PinnableId) => void;
    onOpen: () => void;
}

function MoreLine({ t, place, active, pinned, onTogglePin, onOpen }: MoreLineProps) {
    const { Icon } = place;
    return (
        <li className={`group flex items-center gap-1 rounded-[var(--ui-radius-md)] pr-1.5 ${active ? ROW_ACTIVE : ROW_IDLE}`}>
            <NavLink
                href={place.href}
                onNavigate={onOpen}
                aria-current={active ? 'page' : undefined}
                data-testid={`more-${place.id}`}
                className="flex min-w-0 flex-1 items-start gap-2.5 rounded-[var(--ui-radius-md)] px-2.5 py-1.5 [text-decoration:none]! focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ui-focus)]"
            >
                <Icon className="mt-px size-[18px] shrink-0 text-[var(--ui-text-muted)]" strokeWidth={1.75} aria-hidden="true" />
                <span className="min-w-0 flex-1">
                    <span className="block truncate text-[length:var(--ui-text-md)] leading-5 text-[var(--ui-text)]">{place.label}</span>
                    <span className="block text-[length:var(--ui-text-xs)] leading-4 text-[var(--ui-text-muted)]">{place.line}</span>
                </span>
            </NavLink>
            {place.pinnable && <PinButton t={t} place={place} pinned={pinned} onToggle={onTogglePin} />}
        </li>
    );
}

/** Beside its row, level with it, and wholly inside the window. */
function putBeside(panel: HTMLElement, anchor: HTMLElement) {
    const row = anchor.getBoundingClientRect();
    panel.style.left = `${Math.round(row.right + 14)}px`;
    panel.style.top = `${Math.round(Math.max(8, Math.min(row.top, window.innerHeight - panel.offsetHeight - 8)))}px`;
}

/** Closes on Escape (the focus goes back to More), on a press beside it, and when the focus walks out of it. */
function useDismiss(panel: RefObject<HTMLElement | null>, anchor: RefObject<HTMLElement | null>, close: () => void) {
    useEffect(() => {
        const inside = (n: EventTarget | null) => n instanceof Node && (!!panel.current?.contains(n) || !!anchor.current?.contains(n));
        const onAway = (event: Event) => { if (!inside(event.target)) close(); };
        // Ahead of everything else on the page: Escape closes the panel and nothing under it.
        const onEscape = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            close();
            anchor.current?.focus();
        };
        document.addEventListener('mousedown', onAway);
        document.addEventListener('focusin', onAway);
        document.addEventListener('keydown', onEscape, true);
        return () => {
            document.removeEventListener('mousedown', onAway);
            document.removeEventListener('focusin', onAway);
            document.removeEventListener('keydown', onEscape, true);
        };
    }, [panel, anchor, close]);
}

/** The panel hangs at the end of the document, so Tab off its last line (or Shift+Tab off its first) would land on nothing: the focus goes back to More and the panel closes. */
function useHandBack(panel: RefObject<HTMLElement | null>, anchor: RefObject<HTMLElement | null>, close: () => void) {
    useEffect(() => {
        const element = panel.current;
        if (!element) return undefined;
        const onTab = (event: KeyboardEvent) => {
            if (event.key !== 'Tab') return;
            const stops = Array.from(element.querySelectorAll<HTMLElement>('a[href], button'));
            const edge = event.shiftKey ? stops[0] : stops[stops.length - 1];
            if (document.activeElement !== edge) return;
            event.preventDefault();
            close();
            anchor.current?.focus();
        };
        element.addEventListener('keydown', onTab);
        return () => element.removeEventListener('keydown', onTab);
    }, [panel, anchor, close]);
}

/**
 * What the panel holds: More's places under their headings, then Settings and "Show everything". Help's pictures of
 * the menu (pages/settings/help/MenuPicture) draw the same body, so they change when the panel does.
 */
export function MorePanelBody({ t, places, pins, active, onTogglePin, open }: Pick<MoreMenuProps, 't' | 'places' | 'pins' | 'active' | 'onTogglePin'> & { open: (page: string) => void }) {
    return (
        <>
            <div className="min-h-0 flex-1 overflow-y-auto p-1.5 custom-scrollbar">
                {moreGroups(t, places).map((group, i) => (
                    <section key={group.id} aria-label={group.label} className={i > 0 ? 'mt-2' : undefined} data-testid={`more-group-${group.id}`}>
                        <div className={`px-2.5 pb-1 pt-1.5 ${SECTION_LBL}`} aria-hidden="true">{group.label}</div>
                        <ul className="m-0 list-none p-0">
                            {group.places.map((item) => (
                                <MoreLine key={item.id} t={t} place={item} active={active === item.id} pinned={pins.some((id) => id === item.id)}
                                    onTogglePin={onTogglePin} onOpen={() => open(item.page)} />
                            ))}
                        </ul>
                    </section>
                ))}
            </div>
            <div className="border-t border-[var(--ui-border)] p-1.5">
                <NavLink href={PAGE_ROUTES.settings} onNavigate={() => open('settings')} data-testid="more-settings"
                    className={`flex h-8 items-center gap-2.5 rounded-[var(--ui-radius-md)] px-2.5 text-[length:var(--ui-text-md)] text-[var(--ui-text)] [text-decoration:none]! focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ui-focus)] ${ROW_IDLE}`}>
                    <Settings className="size-[18px] shrink-0 text-[var(--ui-text-muted)]" strokeWidth={1.75} aria-hidden="true" />
                    {t('sidebar.settings', 'Settings')}
                </NavLink>
                <NavLink href={PAGE_ROUTES.toolbox} onNavigate={() => open('toolbox')} aria-current={active === 'overview' ? 'page' : undefined} data-testid="more-all"
                    className={`flex h-8 items-center rounded-[var(--ui-radius-md)] px-2.5 text-[length:var(--ui-text-sm)] text-[var(--ui-text-muted)] [text-decoration:none]! hover:text-[var(--ui-text)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--ui-focus)] ${ROW_IDLE}`}>
                    {t('more_menu.all', 'Show everything')}
                </NavLink>
            </div>
        </>
    );
}

function Panel({ anchor, close, byKeyboard, ...p }: MoreMenuProps & { anchor: RefObject<HTMLButtonElement | null>; close: () => void; byKeyboard: boolean }) {
    const { t, places, pins, active, onTogglePin, onNavigate } = p;
    const ref = useRef<HTMLDivElement>(null);
    useDismiss(ref, anchor, close);
    useHandBack(ref, anchor, close);
    useLayoutEffect(() => {
        const panel = ref.current;
        const row = anchor.current;
        if (!panel || !row) return undefined;
        const keep = () => putBeside(panel, row);
        keep();
        window.addEventListener('resize', keep);
        return () => window.removeEventListener('resize', keep);
    }, [anchor]);
    // The panel hangs at the end of the document: the focus goes in, so Tab walks its lines. Opened from the keyboard
    // it lands on the first line; opened with the mouse on the panel itself, so no line looks chosen (and keeps a pin).
    useEffect(() => {
        const panel = ref.current;
        if (byKeyboard) panel?.querySelector<HTMLElement>('a')?.focus();
        else panel?.focus({ preventScroll: true });
    }, [byKeyboard]);
    // The page that opens takes the focus (its main), not the panel that is gone.
    const open = (page: string) => {
        close();
        onNavigate(page);
        requestAnimationFrame(() => document.getElementById(MAIN_ID)?.focus());
    };
    return createPortal(
        <div
            ref={ref}
            id={PANEL_ID}
            role="group"
            aria-label={t('more_menu.title', 'More')}
            data-testid="more-panel"
            tabIndex={-1}
            data-surface="opaque"
            className="fixed z-50 flex max-h-[calc(100vh-16px)] w-80 flex-col outline-none overflow-hidden rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] shadow-[var(--ui-shadow-float)] [animation:sidebarMenuIn_var(--ui-motion-base)_var(--ui-ease)]"
        >
            <MorePanelBody t={t} places={places} pins={pins} active={active} onTogglePin={onTogglePin} open={open} />
        </div>,
        document.body,
    );
}

/** The More row (or its icon on the rail) and the panel it opens. */
export default function MoreMenu(props: MoreMenuProps) {
    const { t, isOpen, isMobile, lit, onNavigate } = props;
    const [open, setOpen] = useState(false);
    // Enter or Space on the button: a click without a pointer (detail 0).
    const [byKeyboard, setByKeyboard] = useState(false);
    const [close] = useState(() => () => setOpen(false));
    const anchor = useRef<HTMLButtonElement>(null);
    const label = t('more_menu.title', 'More');
    const on = lit || open;
    return (
        <>
            <button
                ref={anchor}
                type="button"
                onClick={(e) => { if (isMobile) { onNavigate('toolbox'); return; } setByKeyboard(e.detail === 0); setOpen((v) => !v); }}
                className={isOpen ? `group ${ROW} ${on ? ROW_ACTIVE : ROW_IDLE}` : `${RAIL_ITEM} ${on ? RAIL_ITEM_ACTIVE : RAIL_ITEM_IDLE}`}
                aria-label={label}
                aria-current={lit ? 'page' : undefined}
                aria-expanded={isMobile ? undefined : open}
                aria-controls={open ? PANEL_ID : undefined}
                data-testid="nav-more"
                data-tour="nav-toolbox"
            >
                <LayoutGrid className={isOpen ? `size-[18px] shrink-0 ${lit ? 'text-[var(--ui-text)]' : 'text-[var(--ui-text-muted)]'}` : 'size-5'} strokeWidth={1.75} aria-hidden="true" />
                {isOpen ? (
                    <>
                        <span className={`min-w-0 flex-1 truncate text-[length:var(--ui-text-md)] text-[var(--ui-text)] ${lit ? 'font-medium' : ''}`}>{label}</span>
                        <ChevronRight className="size-4 shrink-0 text-[var(--ui-text-subtle)]" aria-hidden="true" />
                    </>
                ) : !open && <RailTooltip label={label} />}
            </button>
            {open && <Panel {...props} anchor={anchor} close={close} byKeyboard={byKeyboard} />}
        </>
    );
}
