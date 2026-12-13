import { ChevronDown, ChevronLeft, ChevronRight, LayoutGrid } from 'lucide-react';
import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import Brand from './Brand';
import NavLinks from './NavLinks';
import type { NavModel, NavScreen } from './navModel';
import type { ShellItem } from './shellOptions';
import UserMenu from './UserMenu';
import type { UserMenuViewer } from './UserMenu';
import useTranslation from '@/hooks/useTranslation';
import AppIcon from '@/components/icons/AppIcon';
import type { AppDefinition } from '../../inspector/appDefinition';
import type { NavigateFn } from '../actionRunner/runnerContext';
import { logger } from '@/utils/logger';

/**
 * NavSidebar — the left-rail shell layout (nav.style 'sidebar'). Brand on
 * top, ungrouped screens as items, then groups as sections with a small
 * uppercase label. Active item = soft tint + primary text + a 2px left rail
 * (app-tokens.css .app-nav-item). The collapse toggle at the bottom shrinks
 * the rail to icon-only (width tokens --app-nav-w / --app-nav-w-collapsed)
 * and persists per app in localStorage — no appId, no persistence.
 *
 * `railed` (nav.style 'rail') is the same component permanently collapsed:
 * icon-only, group labels reduced to separators, and NO expand toggle — a rail
 * is a deliberate choice by the app's author, not a viewer preference, so
 * offering a toggle that contradicts the definition would be a lie. Tooltips
 * carry the screen name and its description.
 *
 * Keyboard: one roving tabindex across all items; ArrowUp/ArrowDown move
 * focus, Enter/Space activate (native button behaviour).
 */

function readCollapsed(storageKey: string | null) {
    if (!storageKey) return false;
    try {
        return window.localStorage.getItem(storageKey) === '1';
    } catch {
        return false;
    }
}

interface NavSidebarProps {
    definition: Pick<AppDefinition, 'meta' | 'design'> | null;
    model: NavModel;
    screenId?: string | null;
    onNavigate: NavigateFn | null;
    viewer: UserMenuViewer | null;
    appId?: string | null;
    onExit?: (() => void) | null;
    railed?: boolean;
    workspace?: boolean;
    /** The app's own links (nav.items, schema 3), under the screens. */
    items?: ShellItem[];
    /**
     * A host that knows better than the viewer's kept choice (the editor canvas, whose column
     * is narrow next to the chat and the inspector): start in this state, follow it when it
     * changes, and neither read nor write the kept preference. Undefined keeps the viewer's.
     */
    collapsedDefault?: boolean;
}

/**
 * Whether the sidebar is folded to icons, and the toggle. The viewer's choice is kept per app
 * (no appId, no persistence); a rail is always folded; a host's `collapsedDefault` replaces the
 * kept choice entirely (see NavSidebarProps).
 */
function useSidebarCollapse(appId: string | null, railed: boolean, collapsedDefault: boolean | undefined) {
    const hostDecides = typeof collapsedDefault === 'boolean';
    const storageKey = (appId && !railed && !hostDecides) ? `appStudio.nav.collapsed.${appId}` : null;
    const [userCollapsed, setCollapsed] = useState(() => (hostDecides ? collapsedDefault : readCollapsed(storageKey)));
    // The host's default moved (the canvas column crossed its width): it wins over a toggle made
    // before, the same way a fresh mount would. Adjusted during render, so no frame shows the old state.
    const [followedDefault, setFollowedDefault] = useState(collapsedDefault);
    if (collapsedDefault !== followedDefault) {
        setFollowedDefault(collapsedDefault);
        setCollapsed(collapsedDefault ?? readCollapsed(storageKey));
    }
    const toggleCollapsed = () => {
        setCollapsed((prev) => {
            const next = !prev;
            if (storageKey) {
                try {
                    if (next) window.localStorage.setItem(storageKey, '1');
                    else window.localStorage.removeItem(storageKey);
                } catch (err) { logger.debug('storage unavailable — collapse stays session-only', err); }
            }
            return next;
        });
    };
    return { collapsed: railed || userCollapsed, toggleCollapsed };
}

function useNavigation(model: NavModel, screenId: string | null | undefined, workspace: boolean, collapsed: boolean) {
    const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);

    // Flat focus order (== visual order) for the roving tabindex.
    const [folded, setFolded] = useState<Set<string>>(new Set());
    const hidden = (id: string) => workspace && !collapsed && folded.has(id);
    const flat = useMemo(() => workspace && !collapsed && folded.size
        ? [...model.ungrouped, ...model.groups.flatMap(group => folded.has(group.id) ? [] : group.screens)]
        : model.flat, [workspace, collapsed, folded, model]);
    const activeIndex = Math.max(0, flat.findIndex((s) => s.id === screenId));
    const [focusIndex, setFocusIndex] = useState<number | null>(null);
    const rovingIndex = focusIndex !== null && focusIndex < flat.length ? focusIndex : activeIndex;
    const toggleGroup = (id: string) => {
        const next = new Set(folded);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        setFolded(next);
        setFocusIndex(null);
    };

    const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
        if (!flat.length || (e.target as HTMLElement).closest('[data-bfw-group]')) return;
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        const delta = e.key === 'ArrowDown' ? 1 : -1;
        const next = (rovingIndex + delta + flat.length) % flat.length;
        setFocusIndex(next);
        itemRefs.current[next]?.focus();
    };

    // index of each screen in the flat focus order
    const flatIndex = useMemo(() => new Map(flat.map((s, i) => [s.id, i])), [flat]);

    return { itemRefs, hidden, rovingIndex, toggleGroup, onKeyDown, flatIndex };
}

const NO_ITEMS: ShellItem[] = [];

export default function NavSidebar({ definition, model, screenId, onNavigate, viewer, appId = null, onExit = null, railed = false, workspace = false, items = NO_ITEMS, collapsedDefault }: NavSidebarProps) {
    const { t } = useTranslation();
    const { collapsed, toggleCollapsed } = useSidebarCollapse(appId, railed, collapsedDefault);
    const { itemRefs, hidden, rovingIndex, toggleGroup, onKeyDown, flatIndex } = useNavigation(model, screenId, workspace, collapsed);

    const renderItem = (screen: NavScreen) => {
        const isActive = screen.id === screenId;
        const i = flatIndex.get(screen.id);
        return (
            <button
                key={screen.id}
                ref={(el) => { itemRefs.current[i as number] = el; }}
                type="button"
                onClick={() => onNavigate && onNavigate(screen.id)}
                aria-label={collapsed ? screen.name : undefined}
                aria-current={isActive ? 'page' : undefined}
                data-active={isActive || undefined}
                tabIndex={i === rovingIndex ? 0 : -1}
                // Collapsed, the label is gone, so the tooltip carries both the
                // name and what the screen is for.
                title={collapsed
                    ? [screen.name, screen.description].filter(Boolean).join(' — ')
                    : (screen.description || undefined)}
                className="app-nav-item flex w-full items-center gap-2 px-3 py-2 text-sm font-medium text-left"
            >
                {screen.icon
                    ? <AppIcon name={screen.icon} className="w-4 h-4 shrink-0" />
                    : workspace ? <LayoutGrid className="size-4 shrink-0" aria-hidden /> : <span className="w-4 h-4 shrink-0" aria-hidden="true" />}
                <span className="app-nav-item-label truncate">{screen.name}</span>
            </button>
        );
    };

    return (
        <aside
            className="app-nav-sidebar hidden sm:flex flex-col shrink-0 border-r [border-color:var(--border-default)]! [background:var(--bg-card)]"
            data-collapsed={collapsed || undefined}
            data-railed={railed || undefined}
        >
            <div className="px-3 shrink-0">
                <Brand definition={definition} />
            </div>

            <nav
                className="flex-1 min-h-0 overflow-y-auto px-2 py-1 flex flex-col gap-0.5"
                aria-label={t('studio_apps_runtime.nav.app_screens', 'App screens')}
                onKeyDown={onKeyDown}
            >
                {model.ungrouped.map(renderItem)}
                {model.groups.map((group) => (
                    <div key={group.id} className="flex flex-col gap-0.5" data-app-nav-group={group.id}>
                        {workspace && !collapsed ? (
                            <button type="button" className="bfw-group app-nav-group-label" data-bfw-group=""
                                aria-expanded={!hidden(group.id)} onClick={() => toggleGroup(group.id)}>
                                <span className="truncate">{group.label}</span><ChevronDown size={13} aria-hidden />
                            </button>
                        ) : railed ? (
                            // No room for a word: the group becomes a rule.
                            <div
                                className="mx-3 my-1.5 border-t [border-color:var(--border-subtle)]!"
                                role="separator"
                                aria-label={group.label}
                            />
                        ) : (
                            <div
                                className="app-nav-group-label flex items-center gap-1.5 px-3 pt-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]"
                            >
                                {group.icon ? <AppIcon name={group.icon} className="w-3 h-3 shrink-0" /> : null}
                                <span className="truncate">{group.label}</span>
                            </div>
                        )}
                        {!hidden(group.id) && group.screens.map(renderItem)}
                    </div>
                ))}
                <NavLinks variant="list" items={items} screenId={screenId} onNavigate={onNavigate} />
            </nav>

            <div className="shrink-0 border-t px-2 py-2 flex flex-col gap-1 [border-color:var(--border-subtle)]!">
                <UserMenu viewer={viewer} onExit={onExit} collapsed={collapsed} direction="up" />
                {railed ? null : (
                    <button
                        type="button"
                        onClick={toggleCollapsed}
                        aria-label={collapsed
                            ? t('studio_apps_runtime.nav.expand_navigation', 'Expand navigation')
                            : t('studio_apps_runtime.nav.collapse_navigation', 'Collapse navigation')}
                        title={collapsed
                            ? t('studio_apps_runtime.nav.expand_navigation', 'Expand navigation')
                            : t('studio_apps_runtime.nav.collapse_navigation', 'Collapse navigation')}
                        className="app-nav-item flex w-full items-center gap-2 px-3 py-1.5 text-sm"
                    >
                        {collapsed
                            ? <ChevronRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                            : <ChevronLeft className="w-4 h-4 shrink-0" aria-hidden="true" />}
                        <span className="app-nav-item-label">{t('studio_apps_runtime.nav.collapse', 'Collapse')}</span>
                    </button>
                )}
            </div>
        </aside>
    );
}
