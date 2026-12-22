// The one frame of an admin dashboard page, drawn with the kit: the PageHeader
// (the page's name; its h1 is the page's only title) with the scope in its home
// slot, the page's tabs (ui/Tabs, only when there are more than one), the
// current tab's description as one muted line, then the content. The header and
// the tabs keep the page column (PAGE_COLUMN) at every width, so the title does
// not move between pages:
//   settings  a settings form: in the page column, at most 960 px wide;
//   wide      a list, a grid, a table or a report: the full width of the pane;
//   fill      a tool that owns its scrolling (a list beside a detail, an editor
//             with its own columns, a report with a drawer): the panel fills
//             the pane under the header at its full width.
// On a fill page the panel either pads itself (p-6 md:p-8, its own scrolling
// list), or (`inset`) the frame insets it by the page column's sides, so a list
// beside a detail starts where the title starts. On the other widths the frame
// pads the page and the header stays on top while the page scrolls under it.
// The tabs and the scope come from the dashboard (adminPageChrome); rendered by
// AdminTabContent for every tab, and by the Organisation tab's OrganisationHub
// / OrgSectionBody for its sections.

import type { ReactNode } from 'react';
import { cx, PAGE_COLUMN, TEXT_MD } from '@/ui/cx';
import { PageHeader } from '@/ui/PageHeader';
import { Tabs, tabId, tabPanelId } from '@/ui/Tabs';
import { useTranslation } from '@/hooks/useTranslation';
import { isPolicyTab, useAdminPageChrome, type AdminPageChrome } from './adminPageChrome';

export type AdminPageWidth = 'settings' | 'wide' | 'fill';

interface AdminPageProps {
    /** The page's name, as the menu says it; left out, no header (a host outside the dashboard). */
    title?: string;
    /** The current tab's description: one muted line at the top of the content. */
    description?: ReactNode;
    width?: AdminPageWidth;
    /** A fill page whose panel draws no padding of its own: the frame insets it like the header. */
    inset?: boolean;
    children: ReactNode;
    testId?: string;
}

const TAB_PREFIX = 'admin-page';

/** The panel's box on an inset fill page: the page column's sides and a bottom margin. */
const PANEL_INSET = 'inset-x-4 top-0 bottom-6 md:inset-x-8 md:bottom-8';

/** The tab panel's link to its tab, when the page has a row of tabs. */
function tabPanelProps(chrome: AdminPageChrome | null) {
    if (!chrome || chrome.tabs.length < 2) return {};
    return { role: 'tabpanel', id: tabPanelId(TAB_PREFIX, chrome.activeTab), 'aria-labelledby': tabId(TAB_PREFIX, chrome.activeTab) };
}

function Header({ title, chrome, sticky }: { title: string; chrome: AdminPageChrome | null; sticky: boolean }) {
    const { t } = useTranslation();
    const tabs = chrome?.tabs ?? [];
    const policy = isPolicyTab(chrome?.activeTab);
    return (
        <div className={cx('shrink-0 bg-[var(--ui-bg-surface)]', sticky && 'sticky top-0 z-10')} data-testid="admin-page-header">
            {policy ? (
                <div className="flex flex-wrap items-center justify-between gap-x-4">
                    <PageHeader title={title} className="min-w-0 grow" />
                    {chrome?.home && <div className="min-w-0 max-w-full px-4 pb-2 md:px-8 md:pb-0">{chrome.home}</div>}
                </div>
            ) : <PageHeader title={title} home={chrome?.home} />}
            {chrome && tabs.length > 1 && (
                <div className={PAGE_COLUMN} data-testid="admin-page-tabs">
                    <Tabs
                        items={tabs.map(tab => ({ id: tab.id, label: tab.label, icon: policy ? tab.icon : undefined }))}
                        variant={policy ? 'underline' : 'pill'}
                        wrap={policy}
                        value={chrome.activeTab}
                        onChange={chrome.onSelectTab}
                        label={t('admin_shell.page_tabs', 'Sections of {page}', { page: title })}
                        idPrefix={TAB_PREFIX}
                    />
                </div>
            )}
        </div>
    );
}

function Description({ children, className }: { children?: ReactNode; className?: string }) {
    if (children == null || children === '') return null;
    return <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_MD, className)} data-testid="admin-page-description">{children}</p>;
}

export default function AdminPage({ title, description, width = 'settings', inset = false, children, testId }: AdminPageProps) {
    const chrome = useAdminPageChrome();
    const panel = tabPanelProps(chrome);
    if (width === 'fill') {
        return (
            <div className="flex h-full min-h-0 flex-col [--ui-page-width:100%]" data-testid={testId} data-admin-page-width={width} data-admin-page-inset={inset ? 'true' : undefined}>
                {title != null && <Header title={title} chrome={chrome} sticky={false} />}
                {description != null && description !== '' && <div className={cx(PAGE_COLUMN, 'shrink-0 pt-2')}><Description>{description}</Description></div>}
                <div className="relative min-h-0 flex-1" {...panel}>
                    <div className={cx('absolute', inset ? PANEL_INSET : 'inset-0')}>{children}</div>
                </div>
            </div>
        );
    }
    // The page is at least the pane's height and the content takes what the
    // header leaves: a notice that fills its place (absolute inset-0, such as a
    // refused row) fills the area under the header, never the header itself.
    return (
        <div className="flex min-h-full flex-col [--ui-page-width:100%]" data-testid={testId} data-admin-page-width={width}>
            {title != null && <Header title={title} chrome={chrome} sticky />}
            <div className={cx(PAGE_COLUMN, 'flex flex-1 flex-col pb-6 pt-4 md:pb-8')}>
                <div className={cx('flex w-full flex-1 flex-col gap-6', width === 'settings' && 'max-w-[960px]')}>
                    <Description>{description}</Description>
                    <div className="relative min-w-0 flex-1" data-testid="admin-page-content" {...panel}>{children}</div>
                </div>
            </div>
        </div>
    );
}
