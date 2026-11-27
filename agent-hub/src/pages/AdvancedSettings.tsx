import { Users, Link2, BarChart2, Cloud, FolderGit2, GraduationCap, FileText, Scale, Plug, ShieldCheck, RefreshCw } from 'lucide-react';
import { useState, useEffect } from 'react';
import { SETTINGS_ORG_ID_TO_URL, settingsOrgAdminTarget, settingsPathNamesSection } from '../authedApp/settingsRoutes';
import ComplianceHub from '../components/admin/compliance';
import useComplianceCounts from '../components/admin/compliance/data/useComplianceCounts';
import { SECTIONS as ORG_SECTIONS } from '../components/admin/org/OrgInfoPanel';
import MemoryPanel from '../components/knowledge/memory/MemoryPanel';
import { useSubscriptionContext } from '../components/licensing/SubscriptionContext';
import NavCountBadge from '../components/shared/NavCountBadge';
import { useTranslation } from '../hooks/useTranslation';
import { useViewport } from '../hooks/useViewport';
import { renderSettingsContent } from './settings/shell/renderSettingsContent';
import { SettingsContentPanel, SettingsTitleBar } from './settings/shell/SettingsFrame';
import { findActiveNavItem, getVisibleNavItems, splitNavRows } from './settings/shell/settingsShellData';
import { SettingsSidebar } from './settings/shell/SettingsSidebar';
import { useComplianceNavigation } from './settings/shell/useComplianceNavigation';
import { useDefaultAgentPreference } from './settings/shell/useDefaultAgentPreference';
import { useSettingsAccess } from './settings/shell/useSettingsAccess';
import { useSettingsBounces } from './settings/shell/useSettingsBounces';
import { useSettingsData } from './settings/shell/useSettingsData';
import { useSettingsTab } from './settings/shell/useSettingsTab';
import type { SettingsUser } from './settings/shell/settingsShellTypes';
import type { MemoryView } from '../components/knowledge/memory/memoryTypes';
import { useShellProps } from '@/authedApp/useShellProps';

export { AvatarDisplay } from './settings/shell/AvatarDisplay';

/* ── Org sub-items (use labelKey for i18n) ────────────────────────────────── */
/* Source order (ids, label keys): pinned row for row by the phone's
 * sections.lockstep.test.ts. A desktop draws these pages in the admin
 * dashboard (components/admin/organisation, SETTINGS_ORG_ADMIN_TARGETS); here
 * they name a phone's detail view (Compliance, the no-plan licence page). */
const BASE_ORG_SUB_ITEMS = [
    ...ORG_SECTIONS,                                            // OrgInfoPanel's seven sections (license … info); already use labelKey
    { id: 'org_usage', labelKey: 'settings.usage_monitoring', icon: BarChart2 },
    // Scale (the balance) is the Compliance Center's own glyph.
    { id: 'org_compliance', labelKey: 'settings.compliance', icon: Scale },
    { id: 'org_users', labelKey: 'settings.users_groups', icon: Users },
    { id: 'org_academy', labelKey: 'settings.academy', icon: GraduationCap },
    { id: 'org_integrations', labelKey: 'settings.integrations', icon: Link2 },
    // Remote MCP servers for this organisation, and who uses the server-wide
    // ones (pages/settings → components/mcpLibrary). Licence-gated on the
    // server (mcp_marketplace); the page explains a plan without it.
    { id: 'org_mcp', labelKey: 'mcp_library.nav', icon: Plug },
    // The org-wide rules every MCP request passes through (IP allow-list, who
    // may use MCP, legacy tokens). Org admins only; named tokens live in the
    // member's own Settings → Security.
    { id: 'org_mcp_access', labelKey: 'mcp_access.nav', icon: ShieldCheck },
    { id: 'org_github_sync', labelKey: 'settings.github_sync', icon: FolderGit2 },
    { id: 'org_nextcloud_sync', labelKey: 'settings.nextcloud_sync', icon: Cloud },
    { id: 'org_meeting_templates', labelKey: 'settings.meeting_templates', icon: FileText },
];
// The organisation's Microsoft 365 page (Microsoft365Panel), the dashboard row's
// label.
const AZURE_SUB_ITEM = { id: 'org_azure', labelKey: 'admin_nav.microsoft_365', icon: Cloud };
// The same tab and address for an organisation admin who is not the platform
// admin: the organisation's own group sync (GroupSyncPanel), not the whole page.
const GROUP_SYNC_SUB_ITEM = { id: 'org_azure', labelKey: 'azure.group_sync_nav', icon: RefreshCw };

/* Every org sub-tab id, taken from the URL table: each one has an address
 * there (settingsRoutes.js), so this is the same set without a second list. */
const ALL_ORG_IDS: (string | null)[] = Object.keys(SETTINGS_ORG_ID_TO_URL);

/* The Settings → Connections rows whose connected state lives in `statuses`.
 * Their onSaved fires for connect AND disconnect, so the state is re-read
 * rather than forced to true (which showed "Connected" after a Disconnect, or
 * after a partial save). GitHub is here for the org GitHub Sync row, which is
 * drawn on statuses.githubConnected. */
const STATUS_BACKED_KEYS = ['fireflies', 'youtrack', 'signrequest', 'gamma', 'afas-profit', 'vplan', 'firebird', 'frappe-crm', 'twoba', 'scaleway-billing', 'nmbrs', 'linkedin', 'nextcloud', 'github'];

/* ── URL ⟷ activeTab mapping → authedApp/settingsRoutes.js ────────────────
 * The three segment tables and their two readers used to sit here. They live
 * next to appRoutes.js now, frozen by settingsRoutes.test.js — the settings
 * URL space is a published contract (/app/settings/account/license is a Stripe
 * return URL), not a detail of this screen. Two things changed when they
 * moved: 'security' joined the top-level tabs, so the section the artboard
 * opens on is finally addressable (G1), and the empty rename layer is gone, so
 * a tab's segment IS its id and cannot quietly be pointed at the 'account'
 * group parent (G3).
 */

/* ── Main component ──────────────────────────────────────────────────────── */
interface AdvancedSettingsProps {
    onNavigate?: (path: string, opts?: { replace?: boolean }) => void;
    onLogout?: () => void;
    user?: SettingsUser | null;
    onUpdateUser?: (patch: Partial<SettingsUser>) => void;
    onClose?: () => void;
    onBack?: (() => void) | null;
}

/** A host without navigation (a bare render in a test): the settings stay where they are. */
const noNavigate = () => {};

const AdvancedSettings = ({ onNavigate: onNavigateProp, onLogout, user: userProp, onUpdateUser, onClose }: AdvancedSettingsProps) => {
    const { t } = useTranslation();
    // Inside the app shell the signed-in person and the navigation come from
    // context; a host outside it (a test) still hands them as props.
    const shell = useShellProps({ user: userProp, onNavigate: onNavigateProp });
    const user = shell.user;
    const onNavigate = shell.onNavigate ?? noNavigate;
    // Phones show a trimmed, user-only settings surface (see MOBILE_VISIBLE_TOP_TABS).
    const { isMobile } = useViewport();
    // Orgs with no active plan are routed to the License tab by SubscriptionGate —
    // keep that one reachable on mobile so they can still subscribe.
    const { hasActiveSub } = useSubscriptionContext();
    const { activeTab, setActiveTab, setActiveTabState, orgDeepSegs, setOrgDeepSegs } = useSettingsTab();

    const {
        canSeeOrg, canUseLearning, entitlementsLoading, entitlementsUnknown, projectsOn, canSeeCompliance,
        showComplianceNav, isSelfHosted, isConsumerAccount, isPlatformAdmin,
    } = useSettingsAccess(user);
    // The badge on the Compliance row (a phone's; a desktop opens Compliance in
    // the admin dashboard): ONE cheap call, no poll, `attention_open` only; an
    // unknown or zero count renders nothing (NavCountBadge): a "0" invented
    // while the endpoint has not answered is a lie.
    const { counts: complianceCounts } = useComplianceCounts({
        enabled: !!showComplianceNav && isMobile, poll: false, keys: ['attention_open'],
    });
    const complianceBadge = (
        <NavCountBadge tone="warning" count={complianceCounts?.attention_open} testId="nav-compliance-count" />
    );

    const isOrgSubTab = ALL_ORG_IDS.includes(activeTab);
    // The pages a phone may open although their rows are hidden there: the org
    // licence page when the org has no active plan (SubscriptionGate sends it
    // there to subscribe), and the consumer licence page, which is the Stripe
    // return URL /app/settings/account/license and where /app/billing lands.
    const phoneExemptTab = (activeTab === 'license' && !hasActiveSub)
        || (activeTab === 'consumer_license' && isConsumerAccount);

    const isSimpleMode = !!user?.simpleMode;
    useSettingsBounces({
        isSimpleMode, activeTab, setActiveTab, entitlementsLoading, canUseLearning, isMobile, phoneExemptTab,
    });

    // A desktop opens the organisation's pages in the admin dashboard: an old
    // /app/settings/organisation/<sub> address (a bookmark, a Stripe return, a
    // link) is replaced by its page there, query string and all. A phone keeps
    // them here (the dashboard is desktop-only).
    useEffect(() => {
        if (isMobile) return;
        const target = settingsOrgAdminTarget(activeTab, orgDeepSegs);
        if (target) onNavigate(`${target}${window.location.search}`, { replace: true });
    }, [isMobile, activeTab, orgDeepSegs, onNavigate]);

    const [showMemoryPanel, setShowMemoryPanel] = useState(false);
    // 'review' when the pending-review row of Settings → Memory opened the panel.
    const [memoryPanelView, setMemoryPanelView] = useState<MemoryView>('active');
    const { memoryStats, memoryStatsStatus, agents, statuses, fetchMemoryStats, fetchSettingsStatuses } = useSettingsData();
    // The per-org "License & Usage" section does not exist on self-hosted
    // (licensing is server-wide). On a phone a deep link can still resolve
    // activeTab to 'license'; it goes to Preferences (a desktop redirects above).
    useEffect(() => {
        if (isMobile && isSelfHosted && activeTab === 'license') setActiveTab('preferences');
    }, [isMobile, isSelfHosted, activeTab, setActiveTab]);

    const { defaultAgentMode, setDefaultAgentMode, defaultAgentId, setDefaultAgentId } = useDefaultAgentPreference();

    const handleIntegrationSaved = (key: string) => {
        if (STATUS_BACKED_KEYS.includes(key)) fetchSettingsStatuses();
    };
    const handleClose = () => {
        if (onClose) onClose();
        else window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    };

    const { handleComplianceNavigate } = useComplianceNavigation(onNavigate, setOrgDeepSegs, setActiveTabState);

    const renderContent = () => renderSettingsContent({
        user, activeTab, setActiveTab, isMobile, phoneExemptTab, isOrgSubTab, canSeeOrg, canSeeCompliance, canUseLearning,
        isConsumerAccount, isSelfHosted, isPlatformAdmin, projectsOn, entitlementsUnknown,
        // On a phone the hub owns the way back to the section list (its own top bar).
        complianceHub: (
            <ComplianceHub
                activeSection={orgDeepSegs.seg1 || 'overview'}
                focusCheckId={orgDeepSegs.seg2 || null}
                onNavigate={handleComplianceNavigate}
                onBack={isMobile ? (() => setMobileDetail(false)) : null}
            />
        ),
        defaultAgentMode, setDefaultAgentMode, defaultAgentId, setDefaultAgentId, agents, onLogout, onUpdateUser,
        memoryStats, memoryStatsStatus, fetchMemoryStats, statuses, handleIntegrationSaved,
        openMemoryPanel: (view) => { setMemoryPanelView(view === 'review' ? 'review' : 'active'); setShowMemoryPanel(true); },
    });

    // Mobile master–detail: the section menu ('list') and a single section's
    // content ('detail') are shown one at a time on phones. Desktop shows both
    // side by side and ignores this flag.
    // An address that names a section (/app/settings/appearance, a link, a
    // reload, Back) opens that section's page on a phone, not the list with
    // the row merely highlighted.
    const [mobileDetail, setMobileDetail] = useState(() => settingsPathNamesSection());
    // SubscriptionGate routes a no-plan org to the License tab, and a consumer's
    // Stripe return lands on theirs; surface those directly on mobile (their
    // rows are hidden there) so the plan and the checkout result are visible.
    useEffect(() => {
        if (isMobile && phoneExemptTab) setMobileDetail(true);
    }, [isMobile, phoneExemptTab]);
    // Back and Forward between the list and a section follow the address.
    useEffect(() => {
        const onPop = () => setMobileDetail(settingsPathNamesSection());
        window.addEventListener('popstate', onPop);
        return () => window.removeEventListener('popstate', onPop);
    }, []);

    const handleNavClick = (id: string) => {
        setActiveTab(id);
        if (isMobile) setMobileDetail(true);   // drill into the section
    };

    // Phone title bar shows the section name while in detail view: a top-level
    // row, an org sub-tab or a consumer row (the Stripe return), else the
    // screen title. An organisation page drawn by OrganisationSection (the
    // no-plan licence page) names itself with its own heading, so the bar keeps
    // the screen title there: the page's name is said once.
    const activeNavItem = findActiveNavItem(activeTab, [...BASE_ORG_SUB_ITEMS, isPlatformAdmin ? AZURE_SUB_ITEM : GROUP_SYNC_SUB_ITEM]);
    const mobileInDetail = isMobile && mobileDetail;
    const pageNamesItself = isOrgSubTab && canSeeOrg && activeTab !== 'org_compliance' && activeTab !== 'org_azure';
    const titleLabel = mobileInDetail && activeNavItem && !pageNamesItself ? t(activeNavItem.labelKey) : t('settings.title');
    // The Compliance Center draws its OWN top bar on a phone, so in detail view
    // the settings bar is hidden (two back buttons would mean different things).
    const hideTitleBar = mobileInDetail && activeTab === 'org_compliance';

    // The top-level rows this person gets, split into the settings and the
    // resources below a thin rule (SETTINGS_RESOURCE_TABS). Simple Mode keeps
    // only the first row.
    const { settingsNavRows, resourceNavRows } = splitNavRows(getVisibleNavItems({
        isSimpleMode, canUseLearning, isMobile,
    }));

    return (
        <div className="h-full flex flex-col [background:var(--bg-primary)] [position:relative]">
            {/* ── Title bar ── */}
            {!hideTitleBar && (
                <SettingsTitleBar titleLabel={titleLabel} showMenu={!mobileInDetail} onBack={() => { if (mobileInDetail) setMobileDetail(false); else handleClose(); }} />
            )}

            {/* ── Body ── */}
            {/* Desktop: nav + content side by side. Phone: master–detail — the
                nav list and a section's content are shown one at a time. */}
            <div className="flex-1 flex overflow-hidden">

                {/* ── Sidebar ── */}
                <SettingsSidebar
                    user={user}
                    activeTab={activeTab}
                    isOrgSubTab={isOrgSubTab}
                    isMobile={isMobile}
                    isSimpleMode={isSimpleMode}
                    mobileDetail={mobileDetail}
                    setMobileDetail={setMobileDetail}
                    canSeeOrg={canSeeOrg}
                    showComplianceNav={showComplianceNav}
                    isConsumerAccount={isConsumerAccount}
                    complianceBadge={complianceBadge}
                    settingsNavRows={settingsNavRows}
                    resourceNavRows={resourceNavRows}
                    onNavClick={handleNavClick}
                    setActiveTab={setActiveTab}
                />

                {/* ── Content panel ── */}
                <SettingsContentPanel mobileDetail={mobileDetail} activeTab={activeTab} isOrgSubTab={isOrgSubTab}>
                    {/* An organisation page on a desktop is on its way to the dashboard: nothing renders meanwhile. */}
                    {!isMobile && settingsOrgAdminTarget(activeTab) ? null : renderContent()}
                </SettingsContentPanel>
            </div>

            {showMemoryPanel && (
                <div className="[position:absolute] [inset:0] [z-index:10] [background:var(--bg-primary)]">
                    <MemoryPanel
                        initialView={memoryPanelView}
                        sensitiveOptIn={user?.memorySensitiveOptIn === true}
                        orgMemoryOff={user?.orgMemoryEnabled === false}
                        onChanged={fetchMemoryStats}
                        onClose={() => { setShowMemoryPanel(false); fetchMemoryStats(); }}
                    />
                </div>
            )}
        </div>
    );
};

export default AdvancedSettings;
