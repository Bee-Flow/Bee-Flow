import React from 'react';
import type { ReactNode } from 'react';
import Microsoft365Panel from '@/components/integrations/azure/Microsoft365Panel';
import GroupSyncPanel from '@/components/integrations/azure/GroupSyncPanel';
import { RequireTier } from '@/components/licensing/LicenseContext';
import AppearanceSection from '../AppearanceSection';
import ConsumerBetaFeaturesSection from '../ConsumerBetaFeaturesSection';
import ConsumerIntegrationsSection from '../ConsumerIntegrationsSection';
import ConsumerLicenseSection from '../ConsumerLicenseSection';
import ConsumerPrivacySection from '../ConsumerPrivacySection';
import ConsumerUsageSection from '../ConsumerUsageSection';
import AccountSection from '../account/AccountSection';
import StartPageChoice from '../appearance/StartPageChoice';
import BeePrivacySection from '../bee/BeePrivacySection';
import EditorPreferencesSection from '../EditorPreferencesSection';
import HelpPage from '../help/HelpPage';
import IntegrationsSection from '../IntegrationsSection';
import LearningCenterSection from '../LearningCenterSection';
import MemorySection from '../MemorySection';
import NotificationsSection from '../NotificationsSection';
import OrganisationSection from '../OrganisationSection';
import type { MemoryStats } from '@/components/knowledge/memory/memoryTypes';
import type { PreferencesAgent } from '../PreferencesSection.types';
import { MOBILE_VISIBLE_TAB_SET } from './settingsShellData';
import type { SettingsStatuses, SettingsUser } from './settingsShellTypes';

/** Everything the section switch reads from the settings shell. */
export interface SettingsContentContext {
    user?: SettingsUser | null;
    activeTab: string;
    setActiveTab: (id: string) => void;
    isMobile: boolean;
    phoneExemptTab: boolean;
    isOrgSubTab: boolean;
    canSeeOrg: boolean;
    canSeeCompliance: boolean;
    canUseLearning: boolean;
    isConsumerAccount: boolean;
    isSelfHosted: boolean;
    /** The server's platform-admin test (session isAdmin or role 'admin'). */
    isPlatformAdmin: boolean;
    projectsOn: boolean;
    entitlementsUnknown: boolean;
    /** The Compliance Center, built by the shell (ComplianceHub is JavaScript). */
    complianceHub: ReactNode;
    defaultAgentMode: string;
    setDefaultAgentMode: (mode: string) => void;
    defaultAgentId: string;
    setDefaultAgentId: (id: string) => void;
    agents: PreferencesAgent[];
    onLogout?: () => void;
    onUpdateUser?: (patch: Partial<SettingsUser>) => void;
    memoryStats: MemoryStats | null;
    memoryStatsStatus: 'loading' | 'ok' | 'error';
    fetchMemoryStats: () => void;
    openMemoryPanel: (view?: string) => void;
    statuses: SettingsStatuses;
    handleIntegrationSaved: (key: string) => void;
    /** Opened from the old Security address: Account scrolls to "Sign-in and security". */
    focusSecurity?: boolean;
}

/** Who builds automations also sets how the automation editor behaves. */
function buildsAutomations(user: SettingsUser | null | undefined): boolean {
    const perms = user?.permissions || [];
    return !!user?.isAdmin || perms.includes('all') || perms.includes('use_automations');
}

/** Maps an org sub-tab id to the activeSection prop OrganisationSection expects. */
function orgActiveSectionFor(activeTab: string, isOrgSubTab: boolean): string {
    return isOrgSubTab
        ? (activeTab === 'org_users' ? 'users' : activeTab === 'org_academy' ? 'academy' : activeTab === 'org_integrations' ? 'integrations' : activeTab === 'org_mcp' ? 'mcp' : activeTab === 'org_mcp_access' ? 'mcp_access' : activeTab === 'org_usage' ? 'usage' : activeTab === 'org_azure' ? 'azure' : activeTab === 'org_github_sync' ? 'github_sync' : activeTab === 'org_nextcloud_sync' ? 'nextcloud_sync' : activeTab === 'org_meeting_templates' ? 'meeting_templates' : activeTab)
        : 'license';
}

/** The panel the active tab opens (null when this person may not see it). */
export function renderSettingsContent(ctx: SettingsContentContext): React.ReactNode {
    const {
        user, activeTab, setActiveTab, isMobile, phoneExemptTab, isOrgSubTab, canSeeOrg, canSeeCompliance, canUseLearning,
        isConsumerAccount, isSelfHosted, isPlatformAdmin, projectsOn, entitlementsUnknown, complianceHub,
        defaultAgentMode, setDefaultAgentMode, defaultAgentId, setDefaultAgentId, agents, onLogout, onUpdateUser,
        memoryStats, memoryStatsStatus, fetchMemoryStats, openMemoryPanel, statuses, handleIntegrationSaved, focusSecurity,
    } = ctx;
    const orgActiveSection = orgActiveSectionFor(activeTab, isOrgSubTab);
        // Mobile: never render a hidden section's panel (covers the one frame
        // before the bounce effect moves activeTab to Preferences). The two
        // licence pages in phoneExemptTab stay renderable.
        if (isMobile && !MOBILE_VISIBLE_TAB_SET.has(activeTab) && !phoneExemptTab) {
            return null;
        }
        // Compliance is reachable for pure-DPO users too (admin_compliance
        // without org-admin), so it must not sit behind the canSeeOrg branch.
        // Below-enterprise deep links get the standard UpgradePrompt.
        if (activeTab === 'org_compliance') {
            if (!canSeeCompliance) return null;
            return (
                <RequireTier tier="enterprise" feature="compliance_hub_gdpr">
                    {complianceHub}
                </RequireTier>
            );
        }
        // The organisation's Microsoft 365 page for the platform admin (group sync,
        // identity links, Teams setup). An organisation admin on a self-hosted
        // install gets the org's own group sync there.
        if (activeTab === 'org_azure') {
            if (isPlatformAdmin) return <Microsoft365Panel user={user} />;
            return isSelfHosted && canSeeOrg ? <GroupSyncPanel user={user} /> : null;
        }
        if (isOrgSubTab && canSeeOrg) return <OrganisationSection user={user} activeSection={orgActiveSection} />;
        // Consumer account tabs
        if (activeTab === 'consumer_license' && isConsumerAccount) return <ConsumerLicenseSection user={user} />;
        if (activeTab === 'consumer_privacy' && isConsumerAccount) return <ConsumerPrivacySection />;
        if (activeTab === 'consumer_usage' && isConsumerAccount) return <ConsumerUsageSection />;
        if (activeTab === 'consumer_integrations' && isConsumerAccount) return <ConsumerIntegrationsSection />;
        if (activeTab === 'consumer_beta' && isConsumerAccount) return <ConsumerBetaFeaturesSection />;
        switch (activeTab) {
            case 'preferences': return <AccountSection user={user} onUpdateUser={onUpdateUser} onLogout={onLogout} focusSecurity={focusSecurity} />;
            case 'appearance': return (
                <div className="space-y-10">
                    <AppearanceSection />
                    <StartPageChoice mode={defaultAgentMode} onModeChange={setDefaultAgentMode} agentId={defaultAgentId} onAgentChange={setDefaultAgentId} agents={agents} />
                    {buildsAutomations(user) && <EditorPreferencesSection />}
                </div>
            );
            case 'memory': return (
                <BeePrivacySection
                    projectsOn={projectsOn || entitlementsUnknown}
                    memory={<MemorySection memoryStats={memoryStats} statsStatus={memoryStatsStatus} onRetryStats={fetchMemoryStats} user={user} onUpdateUser={onUpdateUser} onOpenMemory={openMemoryPanel} onImported={fetchMemoryStats} />}
                />
            );
            case 'notifications': return <NotificationsSection showProjects={projectsOn || entitlementsUnknown} />;
            case 'integrations': return <IntegrationsSection statuses={statuses} onSaved={handleIntegrationSaved} user={user} />;
            case 'learning': return canUseLearning ? <LearningCenterSection user={user} /> : null;
            // Help: the organisation's contact (its admins write it here) or
            // Report a problem, Learn (not on a phone, not without the plan),
            // the Bee Flow support inbox on cloud, shortcuts, version.
            case 'help_support': return (
                <HelpPage
                    isSelfHosted={isSelfHosted}
                    canEditContact={canSeeOrg}
                    showLearn={canUseLearning && !isMobile}
                    onOpenLearn={() => setActiveTab('learning')}
                />
            );
            default: return null;
        }
}
