// The admin dashboard's overview (/app/admin with no page): the pages of the
// menu as tiles under their group names, in the tile recipe of More's overview
// (pages/toolbox/MoreOverview: icon, name, one line that says what it is for),
// with a filter over the names, the lines and the tabs. A platform admin sees
// both sides, each under its own heading. Tiles are links to the page's first
// tab, like the menu's rows.

import { useState } from 'react';
import NavLink from '@/components/shell/NavLink';
import { useTranslation } from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { SearchField } from '@/ui/fields';
import { PageHeader } from '@/ui/PageHeader';
import { LibraryPage } from '@/ui/PageTemplates';
import type { AdminRailBlock } from './adminRailRowDef';
import { pageMatches, pagePath, type AdminMenuGroup, type AdminMenuPage, type AdminMenuSide } from './adminPages';

const HEADING = 'm-0 mb-3 font-medium text-[var(--ui-text-muted)]';

/** The sides with only the pages the filter keeps; empty groups and sides left out. */
function filtered(sides: readonly AdminMenuSide[], query: string): AdminMenuSide[] {
    return sides
        .map(side => ({ ...side, groups: side.groups.map(g => ({ ...g, pages: g.pages.filter(p => pageMatches(p, query)) })).filter(g => g.pages.length > 0) }))
        .filter(side => side.groups.length > 0);
}

function Tile({ page, onSelect }: { page: AdminMenuPage; onSelect: (path: string) => void }) {
    const Icon = page.icon;
    const path = pagePath(page);
    return (
        <li className="flex">
            <NavLink
                href={`/admin/${path}`}
                onNavigate={() => onSelect(path)}
                data-testid={`admin-tile-${page.id.replaceAll('/', '-')}`}
                className={cx('flex w-full items-start gap-3 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] px-4 py-3.5 text-left transition-colors [text-decoration:none]! hover:bg-[var(--ui-bg-hover)]', FOCUS_RING)}
            >
                <span className="grid size-9 shrink-0 place-items-center rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]">
                    <Icon className="size-[18px]" strokeWidth={1.75} aria-hidden="true" />
                </span>
                <span className={cx('min-w-0 flex-1', page.description ? '' : 'self-center')}>
                    <span className={cx('block font-medium text-[var(--ui-text)]', TEXT_MD)}>{page.label}</span>
                    {page.description && <span className={cx('mt-0.5 block text-[var(--ui-text-muted)]', TEXT_SM)}>{page.description}</span>}
                </span>
            </NavLink>
        </li>
    );
}

function Group({ group, level, onSelect }: { group: AdminMenuGroup; level: 2 | 3; onSelect: (path: string) => void }) {
    const Heading = level === 2 ? 'h2' : 'h3';
    const id = `admin-overview-${group.id}-${level}`;
    return (
        <section className="mb-8" aria-labelledby={id} data-testid={`admin-overview-group-${group.id}`}>
            <Heading id={id} className={cx(HEADING, TEXT_SM)}>{group.label}</Heading>
            <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2 xl:grid-cols-3">
                {group.pages.map(page => <Tile key={page.id} page={page} onSelect={onSelect} />)}
            </ul>
        </section>
    );
}

interface AdminOverviewProps {
    sides: readonly AdminMenuSide[];
    /** Both sides are shown, each under its own heading. */
    isPlatformAdmin: boolean;
    /** Goes to a path under admin/. */
    onSelect: (path: string) => void;
}

export default function AdminOverview({ sides, isPlatformAdmin, onSelect }: AdminOverviewProps) {
    const { t } = useTranslation();
    const [query, setQuery] = useState('');
    const shown = filtered(sides, query);
    const sideName: Readonly<Record<AdminRailBlock, string>> = {
        org: t('admin_shell.side_org', 'Organisation'),
        instance: t('admin_shell.side_server', 'Server'),
    };
    const headed = isPlatformAdmin && sides.length > 1;
    return (
        <LibraryPage
            header={<PageHeader title={t('admin_shell.overview', 'Overview')} />}
            toolbar={<SearchField value={query} onChange={setQuery} label={t('admin_shell.filter_pages', 'Filter pages')} wrapperClassName="w-full max-w-sm" />}
        >
            <div data-testid="admin-overview">
                {shown.map(side => (
                    <div key={side.id} data-testid={`admin-overview-side-${side.id}`}>
                        {headed && <h2 className={cx('m-0 mb-4 font-semibold text-[var(--ui-text)] text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)]')}>{sideName[side.id]}</h2>}
                        {side.groups.map(group => <Group key={group.id} group={group} level={headed ? 3 : 2} onSelect={onSelect} />)}
                    </div>
                ))}
                {shown.length === 0 && (
                    <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_MD)} data-testid="admin-overview-none">
                        {t('admin_shell.filter_none', 'No page matches "{query}".', { query: query.trim() })}
                    </p>
                )}
            </div>
        </LibraryPage>
    );
}
