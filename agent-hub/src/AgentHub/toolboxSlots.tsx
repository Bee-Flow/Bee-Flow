import type { ReactNode } from 'react';
import { useAppRoute } from '../authedApp/useAppRoute';
import type { ToolboxTab } from '../authedApp/appsAccess';
import { canCreateWebpages } from '../authedApp/appsAccess';
import { morePlaces } from '../authedApp/morePlaces';
import { useMoreAccess } from '../authedApp/useMoreAccess';
import { useStudioPage } from '../authedApp/useStudioPage';
import { useAdminTabAccess } from '../components/admin/dashboard/useAdminTabAccess';
import { useMorePins } from '../components/shell/sidebar/useMorePins';
import { useViewport } from '../hooks/useViewport';
import MoreOverview from '../pages/toolbox/MoreOverview';
import { useEntitlements } from '../components/licensing/EntitlementsContext';
import { useLicenseContext } from '../components/licensing/LicenseContext';
import NotAvailable from '@/components/shared/NotAvailable';
import PhoneTopBar from '@/components/shell/phone/PhoneTopBar';
import ToolboxPlace from '../pages/toolbox/ToolboxPlace';
import { AppsHomePage, FormsHomePage, WebpagesPage } from './hubLazySlots';

type Translate = (key: string, fallback?: string) => string;
type User = NonNullable<Parameters<typeof useMoreAccess>[0]['user']> & { id?: string; organizationId?: string | null; featureFlags?: unknown; [key: string]: unknown } | null;

interface ToolboxSlotProps {
    user: User;
    t: Translate;
    hasPermission: (permission: string) => boolean;
    onNavigate: (page: string, options?: { replace?: boolean }) => void;
}

function AppsDirectory({ user, hasPermission, t }: ToolboxSlotProps) {
    if (!hasPermission('use_apps')) return <NotAvailable feature={t('toolbox.tab.apps', 'Applications')} />;
    return <AppsHomePage scope={user} key={JSON.stringify([user?.id, user?.organizationId])} mayManageApps={hasPermission('manage_apps')} />;
}

function Place({ tab, children, library }: { tab: ToolboxTab; children: ReactNode; library?: { toolbar?: ReactNode } }) {
    return <ToolboxPlace tab={tab} library={library}>{children}</ToolboxPlace>;
}

/**
 * The Webpages tab and the page it opens. The page id comes from the address
 * (/app/toolbox/webpages/<id>); the gallery sits in the Toolbox under its
 * tabs, an open page has its own header (Toolbox / Webpages / name).
 */
function ToolboxWebpages(props: ToolboxSlotProps) {
    const { user, hasPermission, onNavigate } = props;
    const { route } = useAppRoute();
    const { hasFeature } = useLicenseContext();
    const { can } = useEntitlements();
    const webpageUser = user?.id ? { id: user.id, organizationId: user.organizationId || '' } : null;
    return (
        <WebpagesPage
            user={webpageUser}
            initialWebpageId={route.params.webpageId ?? null}
            onWebpageChange={(id) => onNavigate(id ? `webpages/${id}` : 'webpages')}
            onToolbox={() => onNavigate('toolbox')}
            // Apps is for opening a page; making and changing one is Studio's (Studio → Webpages).
            viewOnly
            canCreate={canCreateWebpages({ can, hasLicenseFeature: hasFeature, hasPermission })}
            frame={(content, toolbar) => <Place tab="webpages" library={{ toolbar }}>{content}</Place>}
        />
    );
}

function TabContent({ tab, props }: { tab: ToolboxTab; props: ToolboxSlotProps }) {
    if (tab === 'webpages') return <ToolboxWebpages {...props} />;
    return <Place tab={tab}>{tab === 'apps' ? <AppsDirectory {...props} /> : <FormsHomePage />}</Place>;
}

/** /app/apps: More as a page, fed by the menu's own list. Everyone has at least Help, so it never refuses. */
function ToolboxLanding({ user, hasPermission, onNavigate, t }: ToolboxSlotProps) {
    const { isMobile } = useViewport();
    const { access } = useMoreAccess({ user, hasPermission, isMobile, currentPage: 'toolbox' });
    const { pins, toggle } = useMorePins();
    const studioPage = useStudioPage({ user, hasPermission, isMobile });
    const { canOpenDashboard } = useAdminTabAccess(user);
    return (
        <MoreOverview places={morePlaces(t, access)} pins={pins} onTogglePin={toggle} scope={user} studioPage={studioPage}
            admin={canOpenDashboard && !isMobile && !access.simpleMode} onNavigate={onNavigate} />
    );
}

/**
 * More and the directories behind it in the hub's inline slot (the sidebar
 * stays, like Cowork): the overview (/app/apps), the published apps
 * (/app/apps/list), the forms (/app/forms) and the webpages
 * (/app/apps/webpages). An app tile links on to the standalone run view at
 * /app/apps/:id; a form opens in this tab at /app/forms/:token.
 */
export function toolboxSlot(props: ToolboxSlotProps, tab: ToolboxTab | 'landing') {
    return (
        <PhoneTopBar title={props.t('more_menu.title', 'More')}>
            {tab === 'landing' ? <ToolboxLanding {...props} /> : <TabContent tab={tab} props={props} />}
        </PhoneTopBar>
    );
}
