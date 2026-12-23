import { ArrowLeft } from 'lucide-react';
import type { ReactNode, Ref } from 'react';
import { ManagePolicyButton, PolicyStatus } from '@/components/admin/privacyCompliance/PolicyControls';
import { useLocaleFormat } from '@/hooks/useLocaleFormat';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import { cx } from '@/ui/cx';
import { SHIELD_ROW } from '../shieldLayout';
import type useOrgShield from '../useOrgShield';
import type { ShieldEnvironment } from '../useShieldEnvironment';

type Shield = ReturnType<typeof useOrgShield>;

export default function ShieldPolicyHeader({ shield, readonly, tab, manageButton, onGoTo }: {
    shield: Shield;
    readonly: boolean;
    tab: string;
    manageButton: Ref<HTMLButtonElement>;
    onGoTo: (id: string) => void;
}) {
    const { t } = useTranslation();
    const { conflict, reload, reloading } = shield;
    const management = tab !== 'overview' && tab !== 'activity';
    const back = <ShieldBackButton tab={tab} management={management} onGoTo={onGoTo} t={t} />;
    const settings = tab === 'settings';
    return (
        <div className={cx('shrink-0 px-3 md:px-8', SHIELD_ROW)}>
            <div className={cx(
                tab !== 'overview' && 'pt-3',
                settings && 'flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-[var(--ui-border)] pb-3 max-sm:py-2',
            )}>
                {settings && (
                    <div className="-ml-3 flex min-w-0 items-center gap-1">
                        {back}
                        <h2 className="m-0 border-l border-[var(--ui-border-strong)] pl-4 text-[length:var(--ui-text-xl)] leading-[var(--ui-leading-xl)] font-semibold tracking-tight text-[var(--ui-text)] max-sm:text-[length:var(--ui-text-lg)]">
                            {t('shield_management.settings', 'Privacy Shield settings')}
                        </h2>
                    </div>
                )}
                <PublishedShieldStatus shield={shield} tab={tab}>
                    {management ? !settings && back : !readonly && <ManagePolicyButton buttonRef={manageButton} onClick={() => onGoTo('settings')} />}
                </PublishedShieldStatus>
            </div>
            {tab === 'activity' && back}
            {conflict && (
                <Banner
                    tone="warning"
                    message={t('privacy_compliance.policy_conflict', 'Another administrator changed these settings. Reload their version and review your changes again.')}
                    action={
                        <Button variant="secondary" size="sm" busy={reloading} onClick={() => void reload()}>
                            {t('privacy_compliance.policy_reload', 'Reload settings')}
                        </Button>
                    }
                />
            )}
        </div>
    );
}

function PublishedShieldStatus({ shield, tab, children }: { shield: Shield; tab: string; children: ReactNode }) {
    const { t } = useTranslation();
    const fmt = useLocaleFormat();
    const { saved, guardStatus, guardCheckedAt } = shield;
    const enabled = saved?.enabled === true;
    const available = guardStatus?.configured && guardStatus.reachable;
    const detector = detectorDetail(guardStatus, guardCheckedAt ? fmt.relative(guardCheckedAt) : null, t);
    const detail = tab === 'settings' ? (
        <span className="inline-flex items-center gap-2">
            <span aria-hidden="true" className={cx('size-2 shrink-0 rounded-full',
                available ? 'bg-[var(--ui-success)]' : 'bg-[var(--ui-text-subtle)]')} />
            {detector}
        </span>
    ) : detector;
    return (
        <PolicyStatus
            compact={tab !== 'overview'}
            enabled={enabled}
            tone={enabled && !available ? 'warning' : undefined}
            label={enabled ? t('shield_management.on', 'Protection on') : t('shield_management.off', 'Protection off')}
            detail={detail}
        >
            {children}
        </PolicyStatus>
    );
}

function ShieldBackButton({ tab, management, onGoTo, t }: {
    tab: string;
    management: boolean;
    onGoTo: (id: string) => void;
    t: TranslateFn;
}) {
    if (tab === 'overview') return null;
    const back = management && tab !== 'settings' ? 'settings' : 'overview';
    return (
        <Button variant="ghost" size="sm" icon={ArrowLeft} className="max-sm:min-h-11!" onClick={() => onGoTo(back)}>
            {back === 'overview'
                ? t('privacy_compliance.overview', 'Overview')
                : t('shield_management.settings', 'Privacy Shield settings')}
        </Button>
    );
}

function detectorDetail(guard: ShieldEnvironment['guardStatus'], checked: string | null, t: TranslateFn) {
    if (!guard) return t('shield_management.detector_unknown', 'Detector status unknown');
    if (!guard.configured) return t('shield_management.detector_unconfigured', 'Detector is not configured');
    if (!guard.reachable) return t('shield_management.detector_down', 'Detector unavailable');
    return checked
        ? t('shield_management.detector_checked', 'Detector available · checked {when}', { when: checked })
        : t('shield_management.detector_available', 'Detector available');
}
