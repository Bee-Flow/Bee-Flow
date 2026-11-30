import type { ReactNode } from 'react';
import { useAppRoute } from '../authedApp/useAppRoute';
import type { ToolboxTab } from '../authedApp/appsAccess';
import { canCreateWebpages } from '../authedApp/appsAccess';
import { canOpenMeetings } from '../authedApp/meetingsAccess';
import AppsStart, { type AppsStartSection } from '../pages/toolbox/AppsStart';
import { useEntitlements } from '../components/licensing/EntitlementsContext';
import { useLicenseContext } from '../components/licensing/LicenseContext';
import NotAvailable from '@/components/shared/NotAvailable';
import PhoneTopBar from '@/components/shell/phone/PhoneTopBar';
import ToolboxPlace, { useToolboxTabs } from '../pages/toolbox/ToolboxPlace';
import { AppsHomePage, FormsHomePage, WebpagesPage } from './hubLazySlots';

type Translate = (key: string, fallback?: string) => string;
type User = Parameters<typeof useToolboxTabs>[0] & { id?: string; organizationId?: string | null; [key: string]: unknown } | null;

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

function Place({ tab, props, children, library }: { tab: ToolboxTab; props: ToolboxSlotProps; children: ReactNode; library?: { toolbar?: ReactNode } }) {
    const { user, hasPermission, onNavigate } = props;
    return <ToolboxPlace tab={tab} user={user} hasPermission={hasPermission} onNavigate={onNavigate} library={library}>{children}</ToolboxPlace>;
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
            frame={(content, toolbar) => <Place tab="webpages" props={props} library={{ toolbar }}>{content}</Place>}
        />
    );
}

function TabContent({ tab, props }: { tab: ToolboxTab; props: ToolboxSlotProps }) {
    if (tab === 'webpages') return <ToolboxWebpages {...props} />;
    return <Place tab={tab} props={props}>{tab === 'apps' ? <AppsDirectory {...props} /> : <FormsHomePage />}</Place>;
}

/** /app/toolbox: the Start page of Apps (what this person has in it), or the refusal when they have nothing. */
function ToolboxLanding(props: ToolboxSlotProps) {
    const { user, hasPermission, onNavigate } = props;
    const tabs = useToolboxTabs(user, hasPermission);
    const { hasFeature } = useLicenseContext();
    const meetings = canOpenMeetings({ user, hasLicenseFeature: hasFeature, hasPermission });
    const sections: AppsStartSection[] = [...tabs, ...(meetings ? ['meetings' as const] : [])];
    if (sections.length === 0) return <NotAvailable feature={props.t('toolbox.title', 'Apps')} onBack={() => onNavigate('agents')} />;
    return <AppsStart sections={sections} scope={user} onNavigate={onNavigate} />;
}

/**
 * The Toolbox in the hub's inline slot (the sidebar stays, like Cowork): the
 * published apps (/app/apps), the forms (/app/forms) and the webpages
 * (/app/toolbox/webpages) as tabs of one page. An app tile links on to the
 * standalone run view at /app/apps/:id; a form opens in this tab at
 * /app/forms/:token.
 */
export function toolboxSlot(props: ToolboxSlotProps, tab: ToolboxTab | 'landing') {
    return (
        <PhoneTopBar title={props.t('toolbox.title', 'Apps')}>
            {tab === 'landing' ? <ToolboxLanding {...props} /> : <TabContent tab={tab} props={props} />}
        </PhoneTopBar>
    );
}
