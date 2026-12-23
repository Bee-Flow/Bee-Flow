import { useEffect, useRef, type ReactNode } from 'react';
import { ArrowRight, BookOpen, Building2, Database, Landmark, ListChecks, Mail, Plug, ShieldCheck, ShieldOff, ShieldPlus, SlidersHorizontal, Wrench, type LucideIcon } from 'lucide-react';
import { PolicyLock, PolicyToggle } from '@/components/admin/privacyCompliance/PolicyControls';
import type { TranslateFn } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';
import ShieldSafeguards, { Disclosure } from './ShieldSafeguards';
import { TABS } from '../orgShieldTabs';
import type useOrgShield from '../useOrgShield';

type Shield = ReturnType<typeof useOrgShield>;

const EXTERNAL_RULES = [
    { id: 'InternationalBankingAccountNumber', key: 'shield_management.block_external_iban', icon: Landmark, label: 'Block IBANs in external tools' },
    { id: 'Email', key: 'shield_management.block_external_email', icon: Mail, label: 'Block email addresses in external tools' },
];

export default function ShieldSettings({ shield, readOnly, organisation, focusExternal, onGoTo, onHelp, t }: {
    shield: Shield;
    readOnly: boolean;
    organisation: string;
    focusExternal: boolean;
    onGoTo: (id: string) => void;
    onHelp: () => void;
    t: TranslateFn;
}) {
    const { capabilities, fields: f, saving } = shield;
    const external = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (focusExternal) {
            const target = external.current?.querySelector<HTMLElement>('[role="switch"]:not(:disabled)') || external.current;
            target?.focus();
        }
    }, [focusExternal]);
    const frozen = readOnly || saving;
    return (
        <div className="@container/shield-settings mx-auto w-full max-w-[1760px]">
            {/* Standalone editors still need the target organisation when no surrounding header names it. */}
            <p className={cx('m-0 flex items-center gap-1.5 pb-4 text-[var(--ui-text-muted)] [overflow-wrap:anywhere] [[data-policy-org]_&]:hidden', TEXT_SM)}>
                <Building2 size={14} aria-hidden="true" className="shrink-0" />{organisation}
            </p>
            <OrganisationProtection shield={shield} disabled={frozen} t={t} />
            <div className="mt-4 grid items-start gap-4 @min-[50rem]/shield-settings:grid-cols-2">
                <SettingsSection icon={Wrench} title={t('shield_management.tool_rules', 'Tool rules')}>
                    <PolicyToggle icon={Plug} className={RULE_ROW}
                        title={t('shield_management.scan_apps', 'Scan connected apps')}
                        description={t('shield_management.scan_apps_help', 'Check supported connected app calls for selected data types.')}
                        checked={f.monitorIntegrations}
                        onChange={f.setMonitorIntegrations}
                        disabled={frozen}
                    />
                    <div
                        ref={external} tabIndex={-1} role="group"
                        aria-label={t('shield_management.external_rules', 'External tool rules')}
                        className={FOCUS_RING}
                    >
                        {capabilities.web_search_guard ? EXTERNAL_RULES.map(rule => (
                            <PolicyToggle
                                key={rule.id} icon={rule.icon} className={RULE_ROW}
                                title={t(rule.key, rule.label)}
                                checked={f.toolPiiPolicy.external.blockCategories.includes(rule.id)}
                                onChange={checked => shield.toggleToolPiiCat('external', rule.id, checked)}
                                disabled={frozen}
                            />
                        )) : <div className="px-4 sm:px-5"><PolicyLock title={t('shield_management.external_rules', 'External tool rules')} /></div>}
                    </div>
                    {capabilities.web_search_guard && (
                        <SettingsLink icon={ListChecks} onClick={() => onGoTo('detection')}>
                            {t('shield_management.all_tool_rules', 'All tool rules')}
                        </SettingsLink>
                    )}
                    {capabilities.custom_data_types && (
                        <SettingsLink icon={Database} onClick={() => onGoTo('owndata')}>
                            {t('shield_management.custom_data_types', 'Custom data types')}
                        </SettingsLink>
                    )}
                    {!capabilities.custom_data_types && (
                        <div className="px-4 sm:px-5"><PolicyLock title={t('shield_management.custom_data_types', 'Custom data types')} /></div>
                    )}
                </SettingsSection>
                <SettingsSection icon={ShieldPlus} title={t('shield_safeguards.title', 'Additional safeguards')}>
                    <ShieldSafeguards shield={shield} disabled={frozen} t={t} />
                    <ShieldAdvancedSettings canUseCustomData={capabilities.custom_data_types} onGoTo={onGoTo} onHelp={onHelp} t={t} />
                </SettingsSection>
            </div>
        </div>
    );
}

function OrganisationProtection({ shield, disabled, t }: { shield: Shield; disabled: boolean; t: TranslateFn }) {
    const { fields: f, saved, hasDraft, versioned } = shield;
    const policyDetail = saved?.enabled
        ? t('privacy_compliance.policy_on', 'Privacy Shield is on. Changes take effect after confirmation.')
        : hasDraft
            ? t('privacy_compliance.policy_draft', 'Privacy Shield is off. You are viewing the saved draft.')
            : t('privacy_compliance.policy_off', 'Privacy Shield is off. Changes are saved as a draft until you turn it on.');

    return (
        <PolicyToggle primary icon={f.enabled ? ShieldCheck : ShieldOff}
            className={cx(
                'border px-5! max-sm:px-3! [&>svg]:size-10 [&>svg]:rounded-[var(--ui-radius-md)] [&>svg]:p-2',
                f.enabled
                    ? 'border-[color:color-mix(in_srgb,var(--ui-success)_30%,transparent)] [&>svg]:bg-[var(--ui-bg-surface)]'
                    : 'border-[color:color-mix(in_srgb,var(--ui-warning)_26%,transparent)] bg-[color:color-mix(in_srgb,var(--ui-warning-soft)_55%,var(--ui-bg-surface))]! [&>svg]:bg-[var(--ui-warning-soft)] [&>svg]:text-[var(--ui-warning)]',
            )}
            title={t('shield_management.organisation_protection', 'Organisation protection')}
            description={versioned ? policyDetail : undefined}
            checked={f.enabled}
            onChange={f.setEnabled}
            disabled={disabled}
        />
    );
}

const RULE_ROW = 'min-h-14 px-4 py-2! sm:px-5 has-enabled:hover:bg-[var(--ui-bg-hover)]';

function SettingsSection({ title, icon: Icon, children }: { title: string; icon: LucideIcon; children: ReactNode }) {
    return (
        <section aria-label={title} className="min-w-0 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] [overflow-wrap:anywhere]">
            <h3 className="m-0 flex min-h-14 items-center gap-3 rounded-t-[inherit] bg-[var(--ui-bg-subtle)] px-4 py-3 text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] font-semibold text-[var(--ui-text)] sm:px-5">
                <Icon size={18} aria-hidden="true" className="shrink-0" />
                {title}
            </h3>
            {children}
        </section>
    );
}

function SettingsLink({ icon: Icon, onClick, children }: { icon: LucideIcon; onClick: () => void; children: ReactNode }) {
    return (
        <div className="border-t border-[var(--ui-border)]">
            <Button variant="ghost" icon={Icon} className="h-auto! min-h-14! w-full justify-start! py-2 whitespace-normal! text-start text-[color:color-mix(in_srgb,var(--ui-info)_84%,var(--ui-text))]! sm:px-5!" onClick={onClick}>
                {children}
                <ArrowRight size={16} aria-hidden="true" className="ml-auto shrink-0" />
            </Button>
        </div>
    );
}

function ShieldAdvancedSettings({ canUseCustomData, onGoTo, onHelp, t }: {
    canUseCustomData: boolean;
    onGoTo: (id: string) => void;
    onHelp: () => void;
    t: TranslateFn;
}) {
    return (
        <Disclosure title={t('shield_management.more_settings', 'More settings')} icon={SlidersHorizontal}>
            <div className="flex flex-col items-stretch gap-1">
                {TABS.filter(item => item.id !== 'overview' && (item.id !== 'owndata' || !canUseCustomData)).map(item => (
                    <Button key={item.id} variant="ghost" className="h-auto! min-h-11! justify-start! whitespace-normal! text-start" icon={item.Icon} onClick={() => onGoTo(item.id)}>
                        {t(item.labelKey, item.fallback)}
                    </Button>
                ))}
                <Button variant="ghost" className="h-auto! min-h-11! justify-start! whitespace-normal! text-start" icon={BookOpen} onClick={onHelp}>
                    {t('admin.shield_how_this_works', 'How this works')}
                </Button>
            </div>
        </Disclosure>
    );
}
