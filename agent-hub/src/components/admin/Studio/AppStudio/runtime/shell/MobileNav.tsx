import { Menu } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import AppIcon from '@/components/icons/AppIcon';
import Modal from '@/components/shared/Modal';
import { usePortalDocument } from '@/components/shared/portalRoot';
import AppPortalScope from '../AppPortalScope';
import NavLinks from './NavLinks';
import BottomNav from './BottomNav';
import UserMenu, { type UserMenuViewer } from './UserMenu';
import useTranslation from '@/hooks/useTranslation';
import type { NavModel, NavScreen } from './navModel';
import type { ShellItem } from './shellOptions';
import type { NavigateFn } from '../actionRunner/runnerContext';

/**
 * MobileNav — below 640px both shell styles collapse into the same pattern:
 * a trigger (hamburger + current screen name) opening a bottom-sheet drawer
 * that lists every nav screen, grouped with section labels. Replaces the old
 * native <select> for everyone (approved universal-polish item).
 *
 * variant 'inline' — just the trigger, dropped into the tabs top bar
 *                    (the caller wraps it in the sm:hidden right cluster).
 * variant 'bar'    — a full sm:hidden top bar carrying the brand + trigger,
 *                    for sidebar mode (the sidebar itself is desktop-only).
 *
 * An active nav-hidden screen (reached via a navigate action) still shows as
 * the current name on the trigger and as the active row in the drawer — the
 * same guarantee the old dropdown gave.
 *
 * The slide-up uses the app motion tokens, so design.motion 'none' and
 * prefers-reduced-motion both zero it.
 */

interface MobileNavProps {
    model: NavModel;
    activeScreen: NavScreen | null;
    onNavigate?: NavigateFn | null;
    variant?: 'inline' | 'bar' | 'bottom';
    hideTrigger?: boolean;
    showSingle?: boolean;
    viewer?: UserMenuViewer | null;
    onExit?: (() => void) | null;
    brand?: ReactNode;
    search?: ReactNode;
    /** The app's own links (nav.items, schema 3), listed under the screens. */
    items?: ShellItem[];
    /** Inline only: show the trigger at every width (the corner of a hidden bar), not just on phones. */
    always?: boolean;
}

const NO_ITEMS: ShellItem[] = [];
/** The inline trigger shows on phones only, or at every width as the corner of a hidden bar. */
const INLINE_CLASS: Record<string, string | undefined> = { false: 'sm:hidden', true: undefined };

/** Whether the menu has anything to open: another screen, or a link of the app. */
function hasMenu(model: NavModel, items: ShellItem[], hide?: boolean, single?: boolean) {
    return !hide && (model.flat.length > (single ? 0 : 1) || items.length > 0);
}

function firstRows({ model, activeScreen }: MobileNavProps) {
    // The old select appended an active nav-hidden screen as a selectable
    // value; the drawer keeps that parity by appending it to the top list.
    const inModel = activeScreen && model.flat.some((s) => s.id === activeScreen.id);
    return activeScreen && !inModel ? [...model.ungrouped, activeScreen] : model.ungrouped;
}

export default function MobileNav({ model, activeScreen, onNavigate, variant = 'inline', brand = null, search, items = NO_ITEMS, always = false, viewer = null, onExit, hideTrigger, showSingle }: MobileNavProps) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const doc = usePortalDocument();

    useEffect(() => {
        if (!open) return undefined;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setOpen(false);
        };
        doc.addEventListener('keydown', onKey);
        return () => doc.removeEventListener('keydown', onKey);
    }, [open, doc]);

    const pick = (id: string) => {
        setOpen(false);
        if (onNavigate) onNavigate(id);
    };

    const ungrouped = firstRows({ model, activeScreen });

    // The drawer is the mobile face of whatever the desktop shows, so it
    // carries screen.description too — on a phone that one line is the only
    // thing standing between "Board" and knowing what Board is.
    const renderRow = (screen: NavScreen) => {
        const isActive = screen.id === (activeScreen?.id || null);
        return (
            <button
                key={screen.id}
                type="button"
                onClick={() => pick(screen.id)}
                aria-current={isActive ? 'page' : undefined}
                data-active={isActive || undefined}
                className="app-nav-item flex w-full items-start gap-2.5 px-4 py-2.5 text-sm font-medium text-left"
            >
                {screen.icon
                    ? <AppIcon name={screen.icon} className="w-4 h-4 shrink-0 mt-0.5" />
                    : <span className="w-4 h-4 shrink-0" aria-hidden="true" />}
                <span className="min-w-0">
                    <span className="block truncate">{screen.name}</span>
                    {screen.description ? (
                        <span className="app-menu-description block text-xs font-normal mt-0.5 text-[var(--text-tertiary)]">
                            {screen.description}
                        </span>
                    ) : null}
                </span>
            </button>
        );
    };

    const trigger = (
        <button
            type="button"
            onClick={() => setOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={open}
            className="flex items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm font-medium min-w-0 [border-color:var(--border-default)] [color:var(--text-primary)]! [background:var(--bg-primary)] [border-radius:var(--app-radius)]!"
        >
            <Menu className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="truncate">{activeScreen?.name || 'Menu'}</span>
        </button>
    );

    // Portaled out of the shell, so it carries the app's theme itself (AppPortalScope).
    const drawer = (
        <AppPortalScope open={open}>
        <Modal
            open={open}
            onClose={() => setOpen(false)}
            placement="bottom"
            size="auto"
            variant="bare"
            label={t('studio_apps_runtime.nav.app_screens', 'App screens')}
            className="app-nav-drawer border-t shadow-xl overflow-y-auto pb-3"
        >
            <div>
                <div
                    className="mx-auto mt-2 mb-1 h-1 w-9 rounded-full [background:var(--border-default)]"
                    aria-hidden="true"
                />
                <div className="flex flex-col gap-0.5 px-1 pt-1">
                    {ungrouped.map(renderRow)}
                    {model.groups.map((group) => (
                        <div key={group.id} className="flex flex-col gap-0.5">
                            <div
                                className="app-nav-group-label flex items-center gap-1.5 px-4 pt-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]"
                            >
                                {group.icon ? <AppIcon name={group.icon} className="w-3 h-3 shrink-0" /> : null}
                                <span className="truncate">{group.label}</span>
                            </div>
                            {group.screens.map(renderRow)}
                        </div>
                    ))}
                    <NavLinks variant="drawer" items={items} screenId={activeScreen?.id} onNavigate={onNavigate ?? null} onPicked={() => setOpen(false)} />
                </div>
            </div>
        </Modal>
        </AppPortalScope>
    );

    if (variant === 'bottom') {
        return (
            <>
                <BottomNav screens={model.flat} screenId={activeScreen?.id} onPick={pick}
                    open={open} hasLinks={items.length > 0} onMore={() => setOpen(true)} />
                {drawer}
            </>
        );
    }

    if (variant === 'bar') {
        // With a single nav screen the trigger has nothing to offer — the bar
        // still renders for the brand (the sidebar is hidden on mobile).
        const hasNav = hasMenu(model, items, hideTrigger, showSingle);
        return (
            <div
                className="app-menu-header app-menu-bar sm:hidden flex items-center gap-3 border-b px-4 shrink-0 [border-color:var(--border-default)]! [background:var(--bg-card)]"
            >
                {brand}
                {search}
                {hasNav ? <div className="ml-auto py-1.5 min-w-0">{trigger}</div> : null}
                <UserMenu viewer={viewer} onExit={onExit} direction="down" />
                {hasNav ? drawer : null}
            </div>
        );
    }

    return (
        <div className={INLINE_CLASS[String(always)]} data-app-menu-trigger="">
            {trigger}
            {drawer}
        </div>
    );
}
