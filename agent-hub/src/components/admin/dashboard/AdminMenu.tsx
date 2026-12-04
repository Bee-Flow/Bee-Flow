// The admin menu's content, in the menu dialect of the shell's sidebar
// (sidebar/sidebarTokens: 34 px rows, 14 px labels, 18 px icons, sentence-case
// group names, the chosen row a fill and nothing else). Navigation only: no
// column box, no brand header, no way back; the sidebar's admin panel holds it
// (the dashboard puts it there through a portal, shell/sidebar/AdminMenuSlot).
//
// A platform admin switches between the organisation's pages and the server's
// with "Organisation | Server" at the top; the switch follows the page on
// screen and only changes the list shown (choosing a row navigates). Anyone else
// has the organisation's pages only, under the organisation's name.
//
// Rows are links (NavLink): a middle-click opens a page in a new window. A
// row's address is its page's first tab (adminPages pagePath).

import { LayoutGrid, Maximize2 } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import NavLink from '@/components/shell/NavLink';
import { ROW, ROW_ACTIVE, ROW_IDLE, SECTION_LBL } from '@/components/shell/sidebar/sidebarTokens';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';
import { useTranslation } from '@/hooks/useTranslation';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { SegmentedControl } from '@/ui/SegmentedControl';
import type { AdminRailBlock } from './adminRailRowDef';
import { pagePath, type AdminMenuGroup, type AdminMenuSide } from './adminPages';

export interface AdminMenuProps {
    sides: readonly AdminMenuSide[];
    /** The id of the page on screen; null on the overview or a page the menu does not list. */
    activePageId: string | null;
    /** The overview is on screen. */
    overviewActive?: boolean;
    /** The side of the page on screen: the list the menu opens on. */
    currentSide: AdminRailBlock;
    isPlatformAdmin: boolean;
    /** The organisation's name, the quiet line of a viewer with the organisation side only. */
    orgName: string | null;
    /** Goes to a path under admin/ ('' is the overview). */
    onSelect: (path: string) => void;
}

/** The trailing mark of a row that opens full screen; its name joins the row's accessible name. */
function FullScreenMark() {
    const { t } = useTranslation();
    const label = t('admin_nav.opens_full_screen', 'Opens full screen');
    // The space keeps the row's accessible name words apart ("Product Website Opens full screen").
    return (
        <>
            {' '}
            <span role="img" aria-label={label} title={label} className="ml-auto inline-flex shrink-0 text-[var(--ui-text-subtle)]" data-testid="admin-rail-full-screen">
                <Maximize2 className="size-4" strokeWidth={1.75} aria-hidden="true" />
            </span>
        </>
    );
}

interface MenuRowProps {
    path: string;
    label: string;
    icon: LucideIcon;
    active: boolean;
    testId: string;
    escapesChrome?: boolean;
    onSelect: (path: string) => void;
}

function MenuRow({ path, label, icon: Icon, active, testId, escapesChrome, onSelect }: MenuRowProps) {
    return (
        <NavLink
            href={path ? `/admin/${path}` : '/admin'}
            onNavigate={() => onSelect(path)}
            aria-current={active ? 'page' : undefined}
            data-testid={testId}
            className={cx(ROW, active ? ROW_ACTIVE : ROW_IDLE, '[text-decoration:none]!')}
        >
            <Icon className={cx('size-[18px] shrink-0', active ? 'text-[var(--ui-text)]' : 'text-[var(--ui-text-muted)]')} strokeWidth={1.75} aria-hidden="true" />
            <span className={cx('min-w-0 flex-1 truncate text-[var(--ui-text)]', TEXT_MD, active && 'font-medium')}>{label}</span>
            {escapesChrome && <FullScreenMark />}
        </NavLink>
    );
}

function MenuGroup({ group, activePageId, onSelect }: { group: AdminMenuGroup; activePageId: string | null; onSelect: (path: string) => void }) {
    const headingId = useId();
    return (
        <div className="flex flex-col" data-testid={`admin-menu-group-${group.id}`}>
            <div id={headingId} className={cx('px-2.5 pb-1 pt-3', SECTION_LBL)}>{group.label}</div>
            <ul aria-labelledby={headingId} className="m-0 flex list-none flex-col gap-0.5 p-0">
                {group.pages.map(page => (
                    <li key={page.id}>
                        <MenuRow
                            path={pagePath(page)} label={page.label} icon={page.icon} active={page.id === activePageId}
                            testId={`admin-rail-${page.id.replaceAll('/', '-')}`} escapesChrome={page.tabs.length === 1 && !!page.tabs[0].escapesChrome}
                            onSelect={onSelect}
                        />
                    </li>
                ))}
            </ul>
        </div>
    );
}

/** The side shown: the page's, until the switch chooses the other; a new page on screen brings its own side back. */
function useShownSide(currentSide: AdminRailBlock, sides: readonly AdminMenuSide[]) {
    const [shown, setShown] = useState<AdminRailBlock>(currentSide);
    useAdjustOnChange([currentSide], () => setShown(currentSide));
    const has = sides.some(side => side.id === shown);
    return [has ? shown : (sides[0]?.id ?? 'org'), setShown] as const;
}

export default function AdminMenu({ sides, activePageId, overviewActive = false, currentSide, isPlatformAdmin, orgName, onSelect }: AdminMenuProps) {
    const { t } = useTranslation();
    const navRef = useRef<HTMLElement>(null);
    const [shown, setShown] = useShownSide(currentSide, sides);
    const side = sides.find(s => s.id === shown);
    const switchable = isPlatformAdmin && sides.some(s => s.id === 'instance');
    // A long menu on a short window: keep the current row in view.
    useEffect(() => {
        navRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView?.({ block: 'nearest' });
    }, [activePageId]);

    return (
        <nav ref={navRef} aria-label={t('admin.dashboard_title', 'Admin Dashboard')} className="flex flex-col gap-1" data-testid="admin-menu" data-side={shown}>
            {switchable ? (
                <SegmentedControl
                    label={t('admin_shell.side_label', 'Admin pages for')}
                    value={shown}
                    onChange={setShown}
                    options={[
                        { id: 'org', label: t('admin_shell.side_org', 'Organisation') },
                        { id: 'instance', label: t('admin_shell.side_server', 'Server') },
                    ]}
                    className="mb-2 w-full [&>button]:flex-1"
                />
            ) : (
                <p className={cx('m-0 mb-1 truncate px-2.5 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid="admin-menu-org-name">
                    {orgName ?? t('admin.scope_org', 'Your organisation')}
                </p>
            )}
            <MenuRow path="" label={t('admin_shell.overview', 'Overview')} icon={LayoutGrid} active={overviewActive} testId="admin-rail-overview" onSelect={onSelect} />
            {side?.groups.map(group => <MenuGroup key={group.id} group={group} activePageId={overviewActive ? null : activePageId} onSelect={onSelect} />)}
        </nav>
    );
}
