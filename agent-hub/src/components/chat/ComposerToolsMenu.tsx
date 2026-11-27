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
 *       kind     'action' | 'toggle' | 'panel'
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
import { Plus, ChevronRight } from 'lucide-react';
import useOutsideDismiss from '../../hooks/useOutsideDismiss';
import useTranslation from '../../hooks/useTranslation';
import type { TranslateParams } from '../../hooks/useTranslation';
import type { ComposerTool } from './InputArea/composerTools';

const GROUP_ORDER = ['add', 'create', 'reach', 'mode'];

const MENU_WIDTH = 236;
const FLYOUT_GAP = 8;
// Long enough that sweeping the pointer down the list doesn't fire four
// pickers' worth of fetches on the way past.
const HOVER_DELAY_MS = 140;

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
    const isPanel = item.kind === 'panel';
    const active = item.kind === 'toggle' ? !!item.on : (isPanel ? !!item.open : false);
    const tinted = active || !!item.badge;
    return (
        <button
            type="button"
            role={item.kind === 'toggle' ? 'menuitemcheckbox' : 'menuitem'}
            aria-checked={item.kind === 'toggle' ? !!item.on : undefined}
            aria-haspopup={isPanel ? 'dialog' : undefined}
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

            <span className="[flex:1] min-w-[0] [white-space:nowrap] [overflow:hidden] [text-overflow:ellipsis]">
                {item.label}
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

interface MenuTriggerProps {
    trigger?: { label: string; count?: number } | null;
    open: boolean;
    onToggle: () => void;
    name: string;
    testId: string;
    showDot: boolean;
}

/** The "+" button, or a labelled one ("Tools · 2"). */
function MenuTrigger({ trigger = null, open, onToggle, name, testId, showDot }: MenuTriggerProps) {
    return trigger ? (
        <button
            type="button"
            onClick={onToggle}
            aria-haspopup="menu"
            aria-expanded={open}
            data-testid={`${testId}-button`}
            className={`flex h-[34px] items-center gap-1 rounded-full border border-[var(--border-subtle)] px-3 text-[13px] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)] ${open ? 'bg-[var(--bg-tertiary)] text-[var(--text-primary)]' : 'bg-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-primary)]'}`}
        >
            <span>{trigger.label}</span>
            {Number(trigger.count) > 0 && <span className="text-[var(--text-tertiary)]" data-testid={`${testId}-count`}>· {trigger.count}</span>}
        </button>
    ) : (
        <button
            type="button"
            onClick={onToggle}
            aria-haspopup="menu"
            aria-expanded={open}
            aria-label={name}
            title={name}
            data-testid={`${testId}-button`}
            style={{
                position: 'relative',
                // Block-level, not inline-flex: the root is this component's
                // positioning context for the menu and the flyout, and an
                // inline button would add line-box leading to its height,
                // dropping both of them onto the composer row.
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                width: '34px', height: '34px', borderRadius: '9999px',
                border: '1px solid var(--border-subtle)', padding: 0, cursor: 'pointer',
                background: open ? 'var(--bg-tertiary)' : 'transparent',
                color: open ? 'var(--text-primary)' : 'var(--text-tertiary)',
                transition: 'background 0.15s ease, color 0.15s ease',
            }}
        >
            <Plus
                className={`w-[18px] h-[18px] [transition:transform_0.18s_cubic-bezier(0.22,_1,_0.36,_1)] ${open ? '[transform:rotate(45deg)]' : '[transform:none]'}`}
            />
            {showDot && !open && (
                <span
                    aria-hidden="true"
                    data-testid="composer-tools-dot"
                    className="[position:absolute] [top:2px] [right:2px] w-[6px] h-[6px] [border-radius:9999px] [background:var(--accent-primary)] [box-shadow:0_0_0_2px_var(--bg-primary)]"
                />
            )}
        </button>
    );
}

interface MenuGroupsProps {
    groups: ToolRow[][];
    headings?: Partial<Record<string, string>>;
    onPick: (item: ToolRow) => void;
    onHover: (item: ToolRow) => void;
    t: RowProps['t'];
}

/** The rows, group by group: a divider between groups, a heading where one is given. */
function MenuGroups({ groups, headings = {}, onPick, onHover, t }: MenuGroupsProps) {
    return <>{groups.map((group, gi) => (
        <React.Fragment key={group[0].id}>
            {gi > 0 && (
                <div className="h-[1px] [margin:5px_9px] [background:var(--border-subtle)]" />
            )}
            {headings[group[0].group || 'mode'] && (
                <div role="presentation" className="px-[9px] pb-0.5 pt-1.5 text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-tertiary)]">
                    {headings[group[0].group || 'mode']}
                </div>
            )}
            {group.map(item => <Row key={item.id} item={item} onPick={onPick} onHover={onHover} t={t} />)}
        </React.Fragment>
    ))}</>;
}

/**
 * A request from outside (a starter chip) opens the menu once per new value;
 * 0 is "never asked". Adjusts state while rendering, React's pattern for "a
 * prop changed", so no effect runs a render late.
 */
function useOpenRequest(openRequest = 0, setOpen: (open: boolean) => void) {
    const [seen, setSeen] = useState(openRequest);
    if (openRequest !== seen) {
        setSeen(openRequest);
        if (openRequest > 0) setOpen(true);
    }
}

/** The menu's accessible name. */
function menuNameOf(t: RowProps['t'], menuLabel: string | undefined): string {
    return menuLabel || t('chat.composer.tools_menu', 'Message tools');
}

interface ComposerToolsMenuProps {
    items?: (boolean | ToolRow | null)[];
    className?: string;
    children?: React.ReactNode;
    /**
     * A labelled trigger ("Tools", "Tools · 2") instead of the "+". The count
     * says how many settings differ from the default while the menu is shut.
     */
    trigger?: { label: string; count?: number } | null;
    /** A heading above a group of rows ("Add", "Create"). */
    headings?: Partial<Record<string, string>>;
    /** The test id stem of the trigger and the panel (`<stem>-button`, `<stem>-panel`). */
    testId?: string;
    /** The accessible name of the menu; "Message tools" by default. */
    menuLabel?: string;
    /** Opens the menu from outside (a starter chip): every new value opens it once. */
    openRequest?: number;
}

export default function ComposerToolsMenu({ items = [], className = '', children = null, trigger, headings, testId = 'composer-tools', menuLabel, openRequest }: ComposerToolsMenuProps) {
    const { t } = useTranslation();
    const rows = items.filter(Boolean) as ToolRow[];
    const [open, setOpen] = useState(false);
    const rootRef = useRef<HTMLDivElement>(null);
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

    const openPanelId = rows.find(r => r.kind === 'panel' && r.open)?.id || null;

    // The open rows, in a ref, so the close-everything paths don't have to be
    // rebuilt (and re-bound) on every render of a fresh `items` array.
    const rowsRef = useRef(rows);
    useLayoutEffect(() => {
        rowsRef.current = rows;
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
            if (item.kind !== 'panel') { closePanels(); return; }
            closePanels(item);
            if (!item.open) item.onOpenChange?.(true);
        }, HOVER_DELAY_MS);
    }, [closePanels]);

    // Toggles and pickers stay inside the menu so you can flip two in a row;
    // only an action that acts on the message closes behind itself.
    const pick = useCallback((item: ToolRow) => {
        clearTimeout(hoverTimer.current);
        if (item.disabled) return;
        if (item.kind === 'panel') {
            closePanels(item);
            item.onOpenChange?.(!item.open);
            return;
        }
        if (item.kind !== 'toggle') setOpen(false);
        item.onSelect?.();
    }, [closePanels]);

    const flyout = children && (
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
        </div>
    );

    // No rows means no button — but the handed-off pickers still need their
    // positioning root, so they are never dropped along with it.
    if (rows.length === 0) return <div className={`relative ${className}`}>{flyout}</div>;

    // Collapsed, the button still has to admit that something is switched on —
    // otherwise hiding the row hides the state with it. A labelled trigger says
    // it with its count instead.
    const name = menuNameOf(t, menuLabel);

    const groups = GROUP_ORDER
        .map(g => rows.filter(r => (r.group || 'mode') === g))
        .filter(g => g.length > 0);

    return (
        <div className={`relative ${className}`} ref={rootRef}>
            <MenuTrigger trigger={trigger} open={open} onToggle={() => setOpen(v => !v)} name={name} testId={testId} showDot={rows.some(r => r.dot)} />

            {open && (
                <div
                    role="menu"
                    aria-label={name}
                    data-testid={`${testId}-panel`}
                    data-solid-popover
                    onMouseLeave={() => clearTimeout(hoverTimer.current)}
                    style={{
                        position: 'absolute', bottom: '100%', left: 0, marginBottom: `${FLYOUT_GAP}px`,
                        width: `${MENU_WIDTH}px`, padding: '6px', borderRadius: '16px', zIndex: 50,
                        background: 'var(--bg-card)',
                        border: '1px solid var(--border-subtle)',
                        boxShadow: 'var(--shadow-popover, 0 12px 36px rgba(15,23,42,0.18))',
                        animation: 'modelTierPanelIn 140ms cubic-bezier(0.22, 1, 0.36, 1) both',
                        transformOrigin: 'bottom left',
                    }}
                >
                    <MenuGroups groups={groups} headings={headings} onPick={pick} onHover={hover} t={t} />
                </div>
            )}

            {flyout}
        </div>
    );
}
