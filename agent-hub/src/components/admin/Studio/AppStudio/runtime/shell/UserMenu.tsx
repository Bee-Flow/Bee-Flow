import { useEffect, useRef, useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { usePortalDocument } from '@/components/shared/portalRoot';
import ReportMailToggle from './ReportMailToggle';

/**
 * UserMenu — who is looking at this app. A small initials button that opens
 * a popup with the viewer's name, email and role, plus an "Alle apps" link
 * back to the app directory when the host wired an exit (the editor preview
 * passes none, so the link never shows there).
 *
 * Renders NOTHING without a viewer (editor preview without a preview user,
 * anonymous surfaces) — the shell stays byte-stable for those hosts.
 */

export interface UserMenuViewer {
    name?: string;
    email?: string;
    isOwner?: boolean;
    roleKey?: string | null;
}

interface UserMenuProps {
    viewer?: UserMenuViewer | null;
    onExit?: (() => void) | null;
    collapsed?: boolean;
    direction?: 'up' | 'down';
}

function initialsOf(viewer: UserMenuViewer | null | undefined) {
    const name = (viewer?.name || '').trim();
    if (name) {
        const parts = name.split(/\s+/);
        const first = parts[0]?.[0] || '';
        const last = parts.length > 1 ? parts[parts.length - 1][0] : '';
        return (first + last).toUpperCase() || first.toUpperCase();
    }
    const email = (viewer?.email || '').trim();
    return email ? email[0].toUpperCase() : '?';
}

export default function UserMenu({ viewer, onExit = null, collapsed = false, direction = 'down' }: UserMenuProps) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const rootRef = useRef<HTMLDivElement>(null);
    const doc = usePortalDocument();

    // Close on outside pointerdown / Escape — same pattern as the editor's
    // screen-tab kebab menu.
    useEffect(() => {
        if (!open) return undefined;
        const onDown = (e: PointerEvent) => {
            if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setOpen(false);
        };
        doc.addEventListener('pointerdown', onDown);
        doc.addEventListener('keydown', onKey);
        return () => {
            doc.removeEventListener('pointerdown', onDown);
            doc.removeEventListener('keydown', onKey);
        };
    }, [open, doc]);

    if (!viewer) return null;

    const roleBadge = viewer.isOwner ? t('studio_apps_runtime.user_menu.owner', 'Owner') : (viewer.roleKey || null);
    const popPosition = direction === 'up'
        ? 'bottom-full left-0 mb-1'
        : 'top-full right-0 mt-1';

    return (
        <div ref={rootRef} className="relative shrink-0" data-app-user-menu="true">
            <button
                type="button"
                onClick={() => setOpen((v: boolean) => !v)}
                aria-haspopup="menu"
                aria-expanded={open}
                aria-label={t('studio_apps_runtime.user_menu.account', 'Account: {name}', {
                    name: viewer.name || viewer.email || t('studio_apps_runtime.user_menu.viewer', 'viewer'),
                })}
                className="flex items-center gap-2 rounded-md px-1.5 py-1 text-sm min-w-0 app-nav-hover [color:var(--app-nav-identity,var(--text-secondary))]!"
            >
                <span
                    className="inline-flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-semibold shrink-0 [background:var(--app-nav-badge,var(--app-primary-soft))] [color:var(--app-nav-identity,var(--app-primary))]!"
                    aria-hidden="true"
                >
                    {initialsOf(viewer)}
                </span>
                {collapsed ? null : (
                    <span className="hidden sm:inline truncate max-w-[10rem]">{viewer.name || viewer.email}</span>
                )}
            </button>

            {open ? (
                <div
                    role="menu"
                    className={`app-nav-popup absolute z-40 w-56 rounded-lg border py-1 shadow-xl ${popPosition}`}
                >
                    <div className="px-3 py-2 border-b [border-color:var(--border-subtle)]!">
                        <div className="text-sm font-medium truncate text-[var(--text-primary)]">
                            {viewer.name || viewer.email}
                        </div>
                        {viewer.email ? (
                            <div className="text-xs truncate text-[var(--text-muted)]">{viewer.email}</div>
                        ) : null}
                        {roleBadge ? (
                            <span
                                className="mt-1.5 inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide [background:var(--app-primary-soft)] [color:var(--app-primary)]!"
                            >
                                {roleBadge}
                            </span>
                        ) : null}
                    </div>
                    {onExit ? (
                        <button
                            type="button"
                            role="menuitem"
                            onClick={() => { setOpen(false); onExit(); }}
                            className="flex w-full items-center px-3 py-1.5 text-sm text-left app-nav-hover [color:var(--text-primary)]!"
                        >
                            {t('studio_apps_runtime.user_menu.all_apps', 'All apps')}
                        </button>
                    ) : null}
                    {/* A person's own say over the reports an app mails to them: only in an app that mails any. */}
                    {onExit ? <ReportMailToggle /> : null}
                </div>
            ) : null}
        </div>
    );
}
