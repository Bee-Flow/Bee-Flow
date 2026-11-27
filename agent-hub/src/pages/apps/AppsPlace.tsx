import type { ReactNode } from 'react';
import { canSeeApps, canSeeForms } from '@/authedApp/appsAccess';
import { useEntitlements } from '@/components/licensing/EntitlementsContext';
import { useLicenseContext } from '@/components/licensing/LicenseContext';
import { useTranslation } from '@/hooks/useTranslation';
import { Tabs, tabId, tabPanelId } from '@/ui/Tabs';

/**
 * The Apps place: the published apps and the published forms, as two tabs of
 * one page. The sidebar has one "Apps" row for both; each tab keeps its own
 * address (/app/apps, /app/forms), so a link to either opens on that tab and
 * Back steps between them.
 *
 * The tabs are there for someone who has both. With one of the two the page
 * is that directory alone, as it was; a directory opened by address without
 * the right to it shows its own refusal, without tabs.
 */
export type AppsTab = 'apps' | 'forms';

const TABS_ID = 'apps-place';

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
    const both = canSeeApps({ can, hasPermission }) && canSeeForms({ user, hasLicenseFeature: hasFeature, hasPermission });
    if (!both) return <>{children}</>;
    const items: Array<{ id: AppsTab; label: string }> = [
        { id: 'apps', label: t('shell.apps.tab_apps', 'Apps') },
        { id: 'forms', label: t('shell.apps.tab_forms', 'Forms') },
    ];
    return (
        <div className="flex h-full min-h-0 flex-col bg-[var(--ui-bg-surface)]" data-testid="apps-place">
            <Tabs
                items={items}
                value={tab}
                onChange={(next) => { if (next !== tab) onNavigate(next); }}
                label={t('shell.apps.tabs_label', 'Apps and forms')}
                idPrefix={TABS_ID}
                className="shrink-0 px-4"
            />
            <div role="tabpanel" id={tabPanelId(TABS_ID, tab)} aria-labelledby={tabId(TABS_ID, tab)} className="min-h-0 flex-1">
                {children}
            </div>
        </div>
    );
}
