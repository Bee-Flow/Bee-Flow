/**
 * ComposerToolsMenu — the composer's "+" button and the one panel behind it.
 *
 * The chat composer used to carry up to eight loose icons (attach, media, web
 * search, memory, knowledge bases, voice, skills, apps) in a row under the
 * textarea. Every one of them was a bare glyph whose meaning you had to hover
 * to learn, and together they made the box look busy rather than capable.
 *
 * They all live here now, as named rows in a single quiet panel, grouped by
 * what they actually do:
 *
 *   Add     what goes INTO this message    (files, generated media)
 *   Reach   what the assistant may draw ON (knowledge bases, apps, skills)
 *   Mode    how this turn behaves          (web search, memory, voice)
 *
 * The composer keeps only what is used on nearly every message: "+", the
 * response-depth gauge, and Send.
 *
 * Rows of kind `panel` open as a FLYOUT beside the menu — hover the row and the
 * picker appears to its right, menu still open, the way the left nav's sections
 * work. They still do not implement that picker: each hands off to the
 * component that already owns one (SkillsPopover, AppsPicker, the KB picker,
 * the media menu), passed in as `children` so it positions inside the flyout.
 * One implementation of each picker, one place that decides where it sits.
 *
 * Props:
 *   items — array of row descriptors, rendered in order:
 *     {
 *       id       string   unique, also drives the test id
 *       label    string   the row's name; the only text a row ever shows
 *       icon     Component | string   lucide icon, or an emoji
 *       group    'add' | 'reach' | 'mode'   dividers are drawn between groups
 *       kind     'action' | 'toggle' | 'panel' | 'menu'
 *       rows     row[]    (kind: 'menu') a small menu of rows beside this one
 *       on       bool     toggle state (kind: 'toggle')
 *       open     bool     flyout state (kind: 'panel'), owned by the caller
 *       onOpenChange fn   (kind: 'panel') open/close the caller's picker
 *       badge    number   count chip, e.g. attached KBs or active skills
 *       beta     bool     renders the beta chip
 *       dot      bool     this state is worth advertising while collapsed
 *       disabled bool     row is inert; `hint` says why
 *       hint     string   title text — never rendered as a second line
 *       onSelect fn       'action' and 'toggle' rows only
 *     }
 *     Falsy entries are skipped, so callers can inline their gating.
 *
 *   children — the handed-off pickers, mounted inside the flyout slot. Each is
 *     expected to be `<div class="relative">` wrapping its own absolutely
 *     positioned panel, which is what every picker in this codebase already is.
 */

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import useOutsideDismiss from '../../hooks/useOutsideDismiss';
import useTranslation from '../../hooks/useTranslation';
import { MenuGroups, MenuTrigger, menuNameOf, useOpenRequest, type MenuTriggerLabel } from './ComposerMenuParts';
import type { TranslateParams } from '../../hooks/useTranslation';
import type { ComposerTool } from './InputArea/composerTools';

const GROUP_ORDER = ['add', 'create', 'reach', 'mode'];

const MENU_WIDTH = 236;
const FLYOUT_GAP = 8;
// Long enough that sweeping the pointer down the list doesn't fire four
// pickers' worth of fetches on the way past.
const HOVER_DELAY_MS = 140;

export interface MenuPlacement {
    flip: boolean;
    maxHeight: number | null;
}

const VIEWPORT_MARGIN = 8;

/**
 * Pick the side of the button with room for the menu; when neither side fits
 * it, use the larger one and cap the height so the menu scrolls inside it.
 */
export function placeMenu(button: { top: number; bottom: number }, menuHeight: number, viewportHeight: number): MenuPlacement {
    const room = FLYOUT_GAP + VIEWPORT_MARGIN;
    const above = button.top - room;
    const below = viewportHeight - button.bottom - room;
    if (menuHeight <= above) return { flip: false, maxHeight: null };
    if (menuHeight <= below) return { flip: true, maxHeight: null };
    const flip = below > above;
    return { flip, maxHeight: Math.max(120, Math.floor(flip ? below : above)) };
}

/** Small sliding switch — the only affordance that says "this stays on". */
interface SwitchProps {
    on: boolean;
}

function Switch({ on }: SwitchProps) {
    return (
        <span
            aria-hidden="true"
            style={{
                position: 'relative', display: 'inline-block',
                width: '24px', height: '14px', borderRadius: '9999px',
                background: on ? 'var(--accent-primary)' : 'var(--bg-tertiary)',
                border: '1px solid var(--border-subtle)',
                transition: 'background 0.15s ease',
                flexShrink: 0,
            }}
        >
            <span className={`[position:absolute] [top:1px] [width:10px] [height:10px] [border-radius:9999px] [transition:left_0.15s_ease,_background_0.15s_ease] ${on ? '[left:11px] [background:var(--accent-primary-fg,_#fff)]' : '[left:1px] [background:var(--text-tertiary)]'}`} />
        </span>
    );
}

type ToolRow = Omit<ComposerTool, 'icon'> & { icon: React.ComponentType<{ className?: string; size?: number }> | string; badge?: number };

interface RowProps {
    item: ToolRow;
    onPick: (item: ToolRow) => void;
    onHover: (item: ToolRow) => void;
    t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams) => string;
}

function Row({ item, onPick, onHover, t }: RowProps) {
    const Icon = item.icon;
    const isPanel = item.kind === 'panel' || item.kind === 'menu';
    const active = item.kind === 'toggle' ? !!item.on : (isPanel ? !!item.open : false);
    const tinted = active || !!item.badge;
    return (
        <button
            type="button"
            role={item.kind === 'toggle' ? 'menuitemcheckbox' : 'menuitem'}
            aria-checked={item.kind === 'toggle' ? !!item.on : undefined}
            aria-haspopup={item.kind === 'menu' ? 'menu' : isPanel ? 'dialog' : undefined}
            aria-expanded={isPanel ? !!item.open : undefined}
            disabled={!!item.disabled}
            title={item.hint || item.label}
            data-testid={`composer-tool-${item.id}`}
            onClick={() => onPick(item)}
            onMouseEnter={() => onHover(item)}
            onFocus={() => onHover(item)}
            className="composer-tool-row"
            style={{
                display: 'flex', alignItems: 'center', gap: '10px',
                width: '100%', padding: '7px 9px', borderRadius: '9px',
                border: 'none', textAlign: 'left',
                background: isPanel && item.open ? 'var(--bg-tertiary)' : 'transparent',
                cursor: item.disabled ? 'not-allowed' : 'pointer',
                opacity: item.disabled ? 0.45 : 1,
                color: 'var(--text-primary)',
                font: 'inherit', fontSize: '13px', lineHeight: '18px',
            }}
        >
            <span
                aria-hidden="true"
                className={`[display:inline-flex] [align-items:center] [justify-content:center] [width:16px] [height:16px] [flex-shrink:0] [font-size:14px] ${tinted ? '[color:var(--accent-primary)]' : '[color:var(--text-tertiary)]'}`}
            >
                {typeof Icon === 'string' ? Icon : Icon ? <Icon className="w-4 h-4" /> : null}
            </span>

            <span className="[flex:1] min-w-[0]">
                <span className="block [white-space:nowrap] [overflow:hidden] [text-overflow:ellipsis]">{item.label}</span>
                {item.note && <span className="block text-[length:var(--ui-text-xs)] leading-snug text-[var(--text-secondary)]" data-testid={`composer-tool-${item.id}-note`}>{item.note}</span>}
            </span>

            {item.beta && (
                <span className="[font-size:9px] [font-weight:700] [text-transform:uppercase] [letter-spacing:0.04em] [padding:1px_4px] [border-radius:4px] [flex-shrink:0] [background:var(--bg-tertiary)] [color:var(--text-tertiary)]">{t('chat.composer.beta_badge', 'beta')}</span>
            )}

            {Number(item.badge) > 0 && (
                <span className="[font-size:10px] [font-weight:700] [line-height:15px] min-w-[15px] h-[15px] [padding:0_4px] [border-radius:9999px] [text-align:center] [flex-shrink:0] [background:var(--accent-primary)] [color:var(--accent-primary-fg,#fff)]">{item.badge}</span>
            )}

            {item.kind === 'toggle' && <Switch on={!!item.on} />}
            {isPanel && (
                <ChevronRight
                    aria-hidden="true"
                    className={`w-3.5 h-3.5 [flex-shrink:0] ${item.open ? '[color:var(--text-primary)]' : '[color:var(--text-tertiary)]'}`}
                />
            )}
        </button>
    );
}

interface ComposerToolsMenuProps {
    items?: (boolean | ToolRow | null)[];
    className?: string;
    children?: React.ReactNode;
    /**
     * A labelled trigger ("Tools", "Tools · 2") instead of the "+". The count
     * says how many settings differ from the default while the menu is shut.
     */
    trigger?: MenuTriggerLabel | null;
    /** A heading above a group of rows ("Add", "Create"). */
    headings?: Partial<Record<string, string>>;
    /** The test id stem of the trigger and the panel (`<stem>-button`, `<stem>-panel`). */
    testId?: string;
    /** The accessible name of the menu; "Message tools" by default. */
    menuLabel?: string;
    /** Opens the menu from outside (a starter chip): every new value opens it once. */
    openRequest?: number;
}

/**
 * The small menu beside this one (a row of kind 'menu'): which one is open, the rows with that marked, and every row
 * with those of the small menus (a picker opened from one of them is this menu's flyout as well). Shut with the menu.
 */
function useSubMenu(items: (boolean | ToolRow | null)[], open: boolean) {
    const [chosen, setSubId] = useState<string | null>(null);
    const subId = open ? chosen : null;
    const rows = (items.filter(Boolean) as ToolRow[]).map((r) => (r.kind === 'menu' ? { ...r, open: r.id === subId } : r));
    const flat = rows.flatMap((r) => [r, ...((r.rows ?? []) as ToolRow[])]);
    // What stands beside the menu: a handed-off picker that is open, or the small menu.
    const openPanelId = flat.find(r => r.kind === 'panel' && r.open)?.id || subId;
    return { rows, flat, openPanelId, setSubId, sub: rows.find((r) => r.kind === 'menu' && r.open) };
}

/** Inside a small menu the pointer opens nothing: its pickers open on a click. */
const noHover = () => undefined;

/**
 * The rows of the open small menu. Shaped as the handed-off pickers are (a relative box around an absolute panel),
 * so the same measurement keeps it inside the window.
 */
function SubMenu({ sub, testId, onPick, t }: { sub?: ToolRow; testId: string; onPick: (item: ToolRow) => void; t: RowProps['t'] }) {
    if (!sub) return null;
    return (
        <div className="relative">
            <div role="menu" aria-label={sub.label} data-testid={`${testId}-sub-${sub.id}`} data-solid-popover
                className="absolute bottom-0 left-0 w-[220px] rounded-[16px] border border-[var(--border-subtle)] bg-[var(--bg-card)] p-1.5 shadow-[var(--ui-shadow-float)]">
                {((sub.rows ?? []) as ToolRow[]).map((row) => <Row key={row.id} item={row} onPick={onPick} onHover={noHover} t={t} />)}
            </div>
        </div>
    );
}

/**
 * Where the menu sits against its button: above by default, below when the
 * composer is high in the window (the welcome screen centres it), with a
 * height cap so it scrolls instead of running off the viewport.
 */
function useMenuPlacement(open: boolean, rowCount: number) {
    const rootRef = useRef<HTMLDivElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    const [placement, setPlacement] = useState<MenuPlacement>({ flip: false, maxHeight: null });
    useLayoutEffect(() => {
        if (!open) return;
        const root = rootRef.current;
        const panel = panelRef.current;
        if (!root || !panel) return;
        setPlacement(placeMenu(root.getBoundingClientRect(), panel.scrollHeight, window.innerHeight));
    }, [open, rowCount]);
    return { rootRef, panelRef, placement };
}

export default function ComposerToolsMenu({ items = [], className = '', children = null, trigger, headings, testId = 'composer-tools', menuLabel, openRequest }: ComposerToolsMenuProps) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const { rows, flat, openPanelId, setSubId, sub } = useSubMenu(items, open);
    const { rootRef, panelRef, placement } = useMenuPlacement(open, rows.length);
    const flyoutRef = useRef<HTMLDivElement>(null);
    const hoverTimer = useRef<NodeJS.Timeout | undefined>(undefined);
    // Correction applied when the flyout would run off an edge of the viewport.
    // Mirrored in a ref so the next measurement can subtract the offset already
    // applied — switching pickers measures the new one, not the old placement.
    const [flyoutNudge, setFlyoutNudge] = useState({ x: 0, y: 0 });
    const nudgeRef = useRef({ x: 0, y: 0 });
    useLayoutEffect(() => {
        nudgeRef.current = flyoutNudge;
    });


    // The open rows, in a ref, so the close-everything paths don't have to be
    // rebuilt (and re-bound) on every render of a fresh `items` array.
    const rowsRef = useRef(flat);
    useLayoutEffect(() => {
        rowsRef.current = flat;
    });

    const closePanels = useCallback((except: ToolRow | null = null) => {
        rowsRef.current.forEach((r) => {
            if (r.kind === 'panel' && r.open && r !== except) r.onOpenChange?.(false);
        });
    }, []);

    useEffect(() => () => clearTimeout(hoverTimer.current), []);

    useOpenRequest(openRequest, setOpen);

    useOutsideDismiss(rootRef, () => { setOpen(false); closePanels(); }, { enabled: open, defer: false });

    // Shutting the menu takes its flyout with it — a picker left floating over
    // the conversation with nothing to anchor it reads as a bug.
    useEffect(() => {
        if (!open) closePanels();
    }, [open, closePanels]);

    // The pickers are ~320px wide and ~400px tall, opening to the right of a
    // menu that is itself inset from the composer's left edge — and the
    // composer is not always at the bottom of the window (the empty-chat
    // welcome screen centres it). Either axis can run off, so measure the
    // panel once per flyout and pull it back inside.
    useLayoutEffect(() => {
        if (!openPanelId) { setFlyoutNudge({ x: 0, y: 0 }); return; }
        // Every picker here is `<div class="relative">` wrapping its own
        // absolutely positioned panel — that inner div is the one with a size.
        const panel = flyoutRef.current?.querySelector(':scope > div > div');
        if (!panel) return;
        const m = 8;
        const r = panel.getBoundingClientRect();
        // Undo the offset already on the wrapper to get the natural placement.
        const applied = nudgeRef.current;
        const left = r.left - applied.x;
        const right = r.right - applied.x;
        const top = r.top - applied.y;
        const bottom = r.bottom - applied.y;

        let x = 0;
        if (right > window.innerWidth - m) x = (window.innerWidth - m) - right;
        if (left + x < m) x = m - left;

        let y = 0;
        if (bottom > window.innerHeight - m) y = (window.innerHeight - m) - bottom;
        // A panel taller than the space above the composer gets pinned to the
        // top edge rather than pushed off it; overflowing downward over the
        // composer is the lesser evil, and every picker scrolls internally.
        if (top + y < m) y = m - top;

        setFlyoutNudge({ x: Math.round(x), y: Math.round(y) });
    }, [openPanelId]);

    // Hovering a picker row reveals it beside the menu; hovering anything else
    // puts it away again. Debounced so a pass down the list opens nothing.
    const hover = useCallback((item: ToolRow) => {
        clearTimeout(hoverTimer.current);
        if (item.disabled) return;
        hoverTimer.current = setTimeout(() => {
            setSubId(item.kind === 'menu' ? item.id : null);
            if (item.kind !== 'panel') { closePanels(); return; }
            closePanels(item);
            if (!item.open) item.onOpenChange?.(true);
        }, HOVER_DELAY_MS);
    }, [closePanels, setSubId]);

    // Toggles and pickers stay inside the menu so you can flip two in a row;
    // only an action that acts on the message closes behind itself.
    const pick = useCallback((item: ToolRow) => {
        clearTimeout(hoverTimer.current);
        if (item.disabled) return;
        if (item.kind === 'menu') {
            closePanels();
            setSubId(item.open ? null : item.id);
            return;
        }
        if (item.kind === 'panel') {
            // A picker opened from a small menu takes that menu's place beside this one.
            setSubId(null);
            closePanels(item);
            item.onOpenChange?.(!item.open);
            return;
        }
        if (item.kind !== 'toggle') setOpen(false);
        item.onSelect?.();
    }, [closePanels, setSubId]);


    const flyout = (children || sub) && (
        <div
            ref={flyoutRef}
            data-testid="composer-tools-flyout"
            style={{
                position: 'absolute',
                // Bottom edge level with the menu's, one gap to its right…
                left: `${MENU_WIDTH + FLYOUT_GAP}px`,
                bottom: '100%',
                width: 0, height: 0,
                // …then nudged back inside the viewport if it does not fit.
                transform: `translate(${flyoutNudge.x}px, ${flyoutNudge.y}px)`,
            }}
        >
            {children}
            <SubMenu sub={sub} testId={testId} onPick={pick} t={t} />
        </div>
    );

    // No rows means no button — but the handed-off pickers still need their
    // positioning root, so they are never dropped along with it.
    if (rows.length === 0) return <div className={`relative ${className}`}>{flyout}</div>;

    // Collapsed, the button still has to admit that something is switched on or
    // differs from the default (a skill, memory off, a project) — otherwise
    // hiding the row hides the state with it. A labelled trigger says it with
    // its count instead.
    const name = menuNameOf(t, menuLabel);

    const groups = GROUP_ORDER
        .map(g => rows.filter(r => (r.group || 'mode') === g))
        .filter(g => g.length > 0);

    return (
        <div className={`relative ${className}`} ref={rootRef}>
            <MenuTrigger trigger={trigger} open={open} onToggle={() => { setSubId(null); setOpen(v => !v); }} name={name} testId={testId} showDot={rows.some(r => r.dot || r.changed)} />

            {open && (
                <div
                    role="menu"
                    aria-label={name}
                    ref={panelRef}
                    data-testid={`${testId}-panel`}
                    data-flip={placement.flip ? 'down' : 'up'}
                    data-solid-popover
                    onMouseLeave={() => clearTimeout(hoverTimer.current)}
                    style={{
                        position: 'absolute', left: 0,
                        ...(placement.flip
                            ? { top: '100%', marginTop: `${FLYOUT_GAP}px` }
                            : { bottom: '100%', marginBottom: `${FLYOUT_GAP}px` }),
                        maxHeight: placement.maxHeight ? `${placement.maxHeight}px` : undefined,
                        overflowY: placement.maxHeight ? 'auto' : undefined,
                        width: `${MENU_WIDTH}px`, padding: '6px', borderRadius: '16px', zIndex: 50,
                        background: 'var(--bg-card)',
                        border: '1px solid var(--border-subtle)',
                        boxShadow: 'var(--shadow-popover, 0 12px 36px rgba(15,23,42,0.18))',
                        animation: 'modelTierPanelIn 140ms cubic-bezier(0.22, 1, 0.36, 1) both',
                        transformOrigin: placement.flip ? 'top left' : 'bottom left',
                    }}
                >
                    <MenuGroups groups={groups} headings={headings} renderRow={item => <Row item={item} onPick={pick} onHover={hover} t={t} />} />
                </div>
            )}

            {flyout}
        </div>
    );
}
