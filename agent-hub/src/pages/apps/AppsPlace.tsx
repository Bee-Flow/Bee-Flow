import type { ReactNode } from 'react';
import { canSeeApps, canSeeForms } from '@/authedApp/appsAccess';
import { useEntitlements } from '@/components/licensing/EntitlementsContext';
import { useLicenseContext } from '@/components/licensing/LicenseContext';
import { useTranslation } from '@/hooks/useTranslation';
import { PageHeader } from '@/ui/PageHeader';
import { Tabs, tabId, tabPanelId } from '@/ui/Tabs';
import { cx, PAGE_COLUMN } from '@/ui/cx';

/**
 * The Apps place: the published apps and the published forms, as two tabs of
 * one page. The sidebar has one "Apps" row for both; each tab keeps its own
 * address (/app/apps, /app/forms), so a link to either opens on that tab and
 * Back steps between them.
 *
 * The page has the header every place has ("Apps", or "Forms" for someone
 * who has forms only); the directories below it carry no title of their own.
 * The tabs are there for someone who has both. With one of the two the page
 * is that directory alone; a directory opened by address without the right
 * to it shows its own refusal, without tabs.
 */
export type AppsTab = 'apps' | 'forms';

const TABS_ID = 'apps-place';

/**
 * The directory in the list column of every place (ui/PageTemplates, 960),
 * without its side padding: a directory pads itself by 16 px, and 16 more on a
 * laptop put its toolbar under the title.
 */
const DIRECTORY = 'mx-auto w-full max-w-[var(--ui-page-width)] min-h-0 flex-1 md:px-4';

interface AppsPlaceProps {
    tab: AppsTab;
    user: Parameters<typeof canSeeForms>[0]['user'];
    hasPermission: (permission: string) => boolean;
    onNavigate: (page: AppsTab) => void;
    children: ReactNode;
}

export default function AppsPlace({ tab, user, hasPermission, onNavigate, children }: AppsPlaceProps) {
    const { t } = useTranslation();
    const { hasFeature } = useLicenseContext();
    const { can } = useEntitlements();
    const apps = canSeeApps({ can, hasPermission });
    const both = apps && canSeeForms({ user, hasLicenseFeature: hasFeature, hasPermission });
    const title = tab === 'forms' && !apps ? t('sidebar.forms', 'Forms') : t('sidebar.apps', 'Apps');
    const items: Array<{ id: AppsTab; label: string }> = [
        { id: 'apps', label: t('shell.apps.tab_apps', 'Apps') },
        { id: 'forms', label: t('shell.apps.tab_forms', 'Forms') },
    ];
    return (
        <div className="flex h-full min-h-0 flex-col bg-[var(--ui-bg-surface)] [--ui-page-width:1280px]" data-testid="apps-place">
            <PageHeader title={title} />
            {both ? (
                <>
                    <div className={cx('shrink-0', PAGE_COLUMN)}>
                    <Tabs
                        items={items}
                        value={tab}
                        onChange={(next) => { if (next !== tab) onNavigate(next); }}
                        label={t('shell.apps.tabs_label', 'Apps and forms')}
                        idPrefix={TABS_ID}
                    />
                    </div>
                    <div role="tabpanel" id={tabPanelId(TABS_ID, tab)} aria-labelledby={tabId(TABS_ID, tab)} className={DIRECTORY}>
                        {children}
                    </div>
                </>
            ) : <div className={DIRECTORY}>{children}</div>}
        </div>
    );
}
