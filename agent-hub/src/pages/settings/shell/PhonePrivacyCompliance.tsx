import type { ComponentType, ReactNode } from 'react';
import { Building2, ClipboardCheck, Shield } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { Tabs, tabId, tabPanelId } from '@/ui/Tabs';
import { cx, TEXT_SM } from '@/ui/cx';
import { SettingsTitleBar } from './SettingsFrame';

interface Props {
    active: 'privacy' | 'org_compliance';
    shieldOrg: string | null;
    ShieldEditor: ComponentType<{ orgId: string }>;
    organisation?: string | null;
    compliance: boolean;
    onBack: () => void;
    onChange: (id: string) => void;
    children: ReactNode;
}

const tabsId = 'phone-privacy-compliance';

/** One entry on phones, with each original address and section preserved. */
export function PhonePrivacyCompliance({ active, shieldOrg, ShieldEditor, organisation, compliance, onBack, onChange, children }: Props) {
    const { t } = useTranslation();
    const both = !!shieldOrg && compliance;
    const shield = t('admin_nav.privacy_shield', 'Privacy Shield');
    const title = both ? t('admin_shell.privacy_compliance', 'Privacy & Compliance') : shield;
    const panel = active === 'privacy'
        ? shieldOrg && <ShieldEditor orgId={shieldOrg} />
        : compliance && <div className="h-full overflow-hidden" data-testid="settings-compliance-frame">{children}</div>;
    if (!shieldOrg || !panel) return panel || null;
    return (
        <div className="flex h-full min-w-0 flex-col" data-policy-org={organisation ? '' : undefined}>
            <SettingsTitleBar titleLabel={title} onBack={onBack} />
            {organisation && (
                <div className={cx('flex shrink-0 items-center gap-2 px-4 pt-2 text-[var(--ui-text-muted)]', TEXT_SM)}>
                    <Building2 aria-hidden="true" className="size-4 shrink-0" />
                    <span className="min-w-0 [overflow-wrap:anywhere]">{organisation}</span>
                </div>
            )}
            {both && (
                <Tabs
                    label={title} idPrefix={tabsId} value={active} onChange={onChange} wrap
                    variant="underline" className="shrink-0 px-3"
                    items={[
                        { id: 'org_compliance', label: t('settings.compliance', 'Compliance'), icon: ClipboardCheck },
                        { id: 'privacy', label: shield, icon: Shield },
                    ]}
                />
            )}
            <div className="min-h-0 flex-1" role={both ? 'tabpanel' : undefined}
                id={both ? tabPanelId(tabsId, active) : undefined} aria-labelledby={both ? tabId(tabsId, active) : undefined}>
                {panel}
            </div>
        </div>
    );
}
