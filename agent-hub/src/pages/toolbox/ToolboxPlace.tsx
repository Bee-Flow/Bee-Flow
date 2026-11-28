import type { ReactNode } from 'react';
import { canSeeApps, canSeeForms, canSeeWebpages, toolboxTabs, type ToolboxTab } from '@/authedApp/appsAccess';
import { useEntitlements } from '@/components/licensing/EntitlementsContext';
import { useLicenseContext } from '@/components/licensing/LicenseContext';
import { useTranslation } from '@/hooks/useTranslation';
import { PageHeader } from '@/ui/PageHeader';
import { LibraryPage } from '@/ui/PageTemplates';
import { Tabs, tabId, tabPanelId } from '@/ui/Tabs';
import { cx, PAGE_COLUMN } from '@/ui/cx';

/**
 * The Toolbox: the member place for what other people made to be used, as
 * tabs of one page: the published apps, the forms and the webpages. The
 * sidebar has one "Toolbox" row for all three; each tab keeps its own address
 * (/app/apps, /app/forms, /app/toolbox/webpages), so a link to any of them
 * opens on that tab and Back steps between them.
 *
 * The page has the header every place has ("Toolbox"); the directories below
 * it carry no title of their own. The tabs are there for someone who has two
 * or more; with one the page is that directory alone, and a directory opened
 * by address without the right to it shows its own refusal, without tabs.
 */
export type { ToolboxTab };

const TABS_ID = 'toolbox-place';

/**
 * The directory in the list column of every place (ui/PageTemplates, 1280),
 * without its side padding: a directory pads itself by 16 px, and 16 more on a
 * laptop put its toolbar under the title.
 */
const DIRECTORY = 'mx-auto w-full max-w-[var(--ui-page-width)] min-h-0 flex-1 md:px-4';

type User = Parameters<typeof canSeeForms>[0]['user'];

/** The Toolbox tabs this person has: one answer for the page, its landing address and the sidebar row. */
export function useToolboxTabs(user: User, hasPermission: (permission: string) => boolean): ToolboxTab[] {
    const { hasFeature } = useLicenseContext();
    const { can } = useEntitlements();
    return toolboxTabs({
        apps: canSeeApps({ can, hasPermission }),
        forms: canSeeForms({ user, hasLicenseFeature: hasFeature, hasPermission }),
        webpages: canSeeWebpages({ can, hasLicenseFeature: hasFeature }),
    });
}

interface ToolboxPlaceProps {
    tab: ToolboxTab;
    user: User;
    hasPermission: (permission: string) => boolean;
    onNavigate: (page: ToolboxTab) => void;
    children: ReactNode;
    /**
     * A tab that is a plain library (the webpages) hands its toolbar here and
     * the place is the standard Library page: header, tabs, toolbar, grid.
     * The apps and forms directories bring their own toolbar and scroll.
     */
    library?: { toolbar?: ReactNode };
}

export default function ToolboxPlace({ tab, user, hasPermission, onNavigate, children, library }: ToolboxPlaceProps) {
    const { t } = useTranslation();
    const tabs = useToolboxTabs(user, hasPermission);
    const label: Record<ToolboxTab, string> = {
        apps: t('toolbox.tab.apps', 'Apps'),
        forms: t('toolbox.tab.forms', 'Forms'),
        webpages: t('toolbox.tab.webpages', 'Webpages'),
    };
    const withTabs = tabs.length > 1 && tabs.includes(tab);
    const header = <PageHeader title={t('toolbox.title', 'Toolbox')} />;
    const tabRow = withTabs ? (
        <Tabs
            items={tabs.map((id) => ({ id, label: label[id] }))}
            value={tab}
            onChange={(next) => { if (next !== tab) onNavigate(next); }}
            label={t('toolbox.tabs_label', 'What is in the Toolbox')}
            idPrefix={TABS_ID}
        />
    ) : null;
    if (library) {
        return (
            <LibraryPage header={header} tabs={tabRow} toolbar={library.toolbar}>
                <div data-testid="toolbox-place" {...(withTabs ? { role: 'tabpanel', id: tabPanelId(TABS_ID, tab), 'aria-labelledby': tabId(TABS_ID, tab) } : {})}>
                    {children}
                </div>
            </LibraryPage>
        );
    }
    return (
        <div className="flex h-full min-h-0 flex-col bg-[var(--ui-bg-surface)] [--ui-page-width:1280px]" data-testid="toolbox-place">
            {header}
            {withTabs ? (
                <>
                    <div className={cx('shrink-0', PAGE_COLUMN)}>{tabRow}</div>
                    <div role="tabpanel" id={tabPanelId(TABS_ID, tab)} aria-labelledby={tabId(TABS_ID, tab)} className={DIRECTORY}>
                        {children}
                    </div>
                </>
            ) : <div className={DIRECTORY}>{children}</div>}
        </div>
    );
}
