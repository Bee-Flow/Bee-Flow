import type { ReactNode } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import { Tabs, tabId, tabPanelId } from '@/ui/Tabs';
import { SettingsTitleBar } from './SettingsFrame';
import OrgGuardrails from '@/components/admin/security/guardrails/OrgGuardrails';

interface Props {
    active: 'privacy' | 'org_compliance';
    shieldOrg: string | null;
    compliance: boolean;
    onBack: () => void;
    onChange: (id: string) => void;
    children: ReactNode;
}

const tabsId = 'phone-privacy-compliance';

/** One entry on phones, with each original address and section preserved. */
export function PhonePrivacyCompliance({ active, shieldOrg, compliance, onBack, onChange, children }: Props) {
    const { t } = useTranslation();
    const both = !!shieldOrg && compliance;
    const shield = t('admin_nav.privacy_shield', 'Privacy Shield');
    const title = both ? t('admin_shell.privacy_compliance', 'Privacy & Compliance') : shield;
    const panel = active === 'privacy'
        ? shieldOrg && (
            <div className="flex h-full flex-col">
                <SettingsTitleBar titleLabel={title} onBack={onBack} />
                <div className="min-h-0 flex-1">
                    <OrgGuardrails orgId={shieldOrg} />
                </div>
            </div>
        )
        : compliance && <div className="h-full overflow-hidden" data-testid="settings-compliance-frame">{children}</div>;
    if (!both) return panel || null;
    return (
        <div className="flex h-full flex-col">
            <Tabs
                label={title} idPrefix={tabsId} value={active} onChange={onChange} className="shrink-0 px-3" wrap
                items={[
                    { id: 'org_compliance', label: t('settings.compliance', 'Compliance') },
                    { id: 'privacy', label: shield },
                ]}
            />
            <div className="min-h-0 flex-1" role="tabpanel" id={tabPanelId(tabsId, active)} aria-labelledby={tabId(tabsId, active)}>
                {panel}
            </div>
        </div>
    );
}
