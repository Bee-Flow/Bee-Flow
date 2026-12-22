import { useEffect, useRef } from 'react';
import { ArrowRight, BookOpen, Building2, ChevronDown, Database, Landmark, Mail, Plug, ShieldCheck } from 'lucide-react';
import { PolicyHeading, PolicyLock, PolicyToggle } from '@/components/admin/privacyCompliance/PolicyControls';
import type { TranslateFn } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_SM } from '@/ui/cx';
import ShieldSafeguards from './ShieldSafeguards';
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
    const { capabilities, fields: f, saved, hasDraft, versioned, saving } = shield;
    const external = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (focusExternal) {
            const target = external.current?.querySelector<HTMLElement>('[role="switch"]:not(:disabled)') || external.current;
            target?.focus();
        }
    }, [focusExternal]);
    const frozen = readOnly || saving;
    const policyDetail = saved?.enabled
        ? t('privacy_compliance.policy_on', 'Privacy Shield is on. Changes take effect after confirmation.')
        : hasDraft
            ? t('privacy_compliance.policy_draft', 'Privacy Shield is off. You are viewing the saved draft.')
            : t('privacy_compliance.policy_off', 'Privacy Shield is off. Changes are saved as a draft until you turn it on.');

    return (
        <div className="@container/shield-settings">
            <PolicyHeading title={t('shield_management.settings', 'Privacy Shield settings')} />
            {/* Standalone editors still need the target organisation when no surrounding header names it. */}
            <p className={cx('m-0 -mt-2 flex items-center gap-1.5 pb-4 text-[var(--ui-text-muted)] [overflow-wrap:anywhere] [[data-policy-org]_&]:hidden', TEXT_SM)}>
                <Building2 size={14} aria-hidden="true" className="shrink-0" />{organisation}
            </p>
            <PolicyToggle primary icon={ShieldCheck}
                title={t('shield_management.organisation_protection', 'Organisation protection')}
                description={versioned ? policyDetail : undefined}
                checked={f.enabled}
                onChange={f.setEnabled}
                disabled={frozen}
            />
            <div className="mt-5 grid items-start gap-5 @min-[50rem]/shield-settings:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
                <section className="min-w-0">
                    <PolicyHeading title={t('shield_management.tool_rules', 'Tool rules')} />
                    <PolicyToggle icon={Plug}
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
                                key={rule.id} icon={rule.icon}
                                title={t(rule.key, rule.label)}
                                checked={f.toolPiiPolicy.external.blockCategories.includes(rule.id)}
                                onChange={checked => shield.toggleToolPiiCat('external', rule.id, checked)}
                                disabled={frozen}
                            />
                        )) : <PolicyLock title={t('shield_management.external_rules', 'External tool rules')} />}
                    </div>
                    <div className="flex flex-wrap gap-2 border-t border-[var(--ui-border)] pt-3 empty:hidden">
                        {capabilities.web_search_guard && <AllToolRules onOpen={() => onGoTo('detection')} t={t} />}
                        {capabilities.custom_data_types && (
                            <Button variant="secondary" icon={Database} className="max-sm:min-h-11!" onClick={() => onGoTo('owndata')}>
                                {t('shield_management.custom_data_types', 'Custom data types')}<ArrowRight size={15} aria-hidden="true" />
                            </Button>
                        )}
                    </div>
                    {!capabilities.custom_data_types && <PolicyLock title={t('shield_management.custom_data_types', 'Custom data types')} />}
                </section>
                <div className="min-w-0 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] px-4 pt-4 sm:px-5">
                    <ShieldSafeguards shield={shield} disabled={frozen} t={t} />
                    <ShieldAdvancedSettings canUseCustomData={capabilities.custom_data_types} onGoTo={onGoTo} onHelp={onHelp} t={t} />
                </div>
            </div>
        </div>
    );
}

function AllToolRules({ onOpen, t }: { onOpen: () => void; t: TranslateFn }) {
    return (
        <Button variant="secondary" className="max-sm:min-h-11!" onClick={onOpen}>
            {t('shield_management.all_tool_rules', 'All tool rules')}<ArrowRight size={15} aria-hidden="true" />
        </Button>
    );
}

function ShieldAdvancedSettings({ canUseCustomData, onGoTo, onHelp, t }: {
    canUseCustomData: boolean;
    onGoTo: (id: string) => void;
    onHelp: () => void;
    t: TranslateFn;
}) {
    return (
        <details className={cx('group border-t border-[var(--ui-border)] py-1', TEXT_SM)}>
            <summary className={cx('flex min-h-11 list-none cursor-pointer items-center justify-between gap-2 font-semibold text-[var(--ui-text)] [&::-webkit-details-marker]:hidden', FOCUS_RING)}>
                {t('shield_management.more_settings', 'More settings')}
                <ChevronDown size={16} aria-hidden="true" className="shrink-0 text-[var(--ui-text-muted)] group-open:rotate-180" />
            </summary>
            <div className="mt-2 flex flex-wrap gap-2 pb-3">
                {TABS.filter(item => item.id !== 'overview' && (item.id !== 'owndata' || !canUseCustomData)).map(item => (
                    <Button key={item.id} variant="secondary" size="sm" icon={item.Icon} onClick={() => onGoTo(item.id)}>
                        {t(item.labelKey, item.fallback)}
                    </Button>
                ))}
                <Button variant="ghost" size="sm" icon={BookOpen} onClick={onHelp}>
                    {t('admin.shield_how_this_works', 'How this works')}
                </Button>
            </div>
        </details>
    );
}
