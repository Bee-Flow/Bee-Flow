import { ChevronRight, Scale, ShieldCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { CONSUMER_NAV_ITEMS, NavDivider, NavItem } from './SettingsNav';
import type { NavRow } from './SettingsNav';

export interface SettingsNavListProps {
    activeTab: string;
    isOrgSubTab: boolean;
    isMobile: boolean;
    /** The five section rows. */
    rows: NavRow[];
    showComplianceNav: boolean;
    showShieldNav: boolean;
    complianceBadge: ReactNode;
    /** Org-less cloud account: its plan, privacy, usage, integrations and beta rows (desktop). */
    showConsumerRows: boolean;
    onNavClick: (id: string) => void;
}

/**
 * The settings sub-navigation: the five sections (Account, Appearance, Bee
 * and privacy, Notifications, Connections), plus Compliance on a phone and
 * the account rows of an org-less cloud account. On a desktop it is the 200 px
 * column of SettingsPage; on a phone it is the whole first screen, and each
 * row opens its section's own page. The profile is shown once, in Account.
 */
export function SettingsNavList({
    activeTab, isOrgSubTab, isMobile, rows, showComplianceNav, showShieldNav, complianceBadge, showConsumerRows, onNavClick,
}: SettingsNavListProps) {
    const { t } = useTranslation();
    const Icon = showShieldNav ? ShieldCheck : Scale;
    const privacyLabel = showComplianceNav && showShieldNav
        ? t('admin_shell.privacy_compliance', 'Privacy & Compliance')
        : showShieldNav ? t('admin_nav.privacy_shield', 'Privacy Shield') : t('settings.compliance');
    // A phone row leads to a page of its own: a chevron says so.
    const chevron = isMobile ? <ChevronRight className="h-4 w-4 text-[var(--text-muted)]" aria-hidden="true" /> : undefined;
    return (
        <div className="space-y-px" role="navigation" aria-label={t('settings.title', 'Settings')} data-testid="settings-nav">
            {rows.map(item => (
                <NavItem
                    key={item.id}
                    {...item}
                    label={t(item.labelKey)}
                    isActive={!isMobile && activeTab === item.id && !isOrgSubTab}
                    onClick={onNavClick}
                    rightSlot={chevron}
                    size={isMobile ? 'lg' : 'md'}
                />
            ))}

            {/* Compliance on a phone. A desktop opens it in the admin
                dashboard, which a phone does not have; the deadline a DPO is
                chasing does not wait for a laptop. */}
            {isMobile && (showComplianceNav || showShieldNav) && (
                <NavItem
                    id={showComplianceNav ? 'org_compliance' : 'privacy'}
                    label={privacyLabel}
                    icon={<Icon className="w-[15px] h-[15px] text-[var(--kind-compliance)]" />}
                    isActive={false}
                    onClick={onNavClick}
                    rightSlot={<>{showComplianceNav && complianceBadge}{chevron}</>}
                    size="lg"
                />
            )}

            {showConsumerRows && (
                <>
                    <NavDivider />
                    {CONSUMER_NAV_ITEMS.map(item => (
                        <NavItem
                            key={item.id}
                            {...item}
                            label={t(item.labelKey)}
                            isActive={activeTab === item.id}
                            onClick={onNavClick}
                        />
                    ))}
                </>
            )}
        </div>
    );
}
