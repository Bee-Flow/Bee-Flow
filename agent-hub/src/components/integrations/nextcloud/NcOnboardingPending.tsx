import { RefreshCw, Clock } from 'lucide-react';
import beeFlowLogo from '@/assets/bee-flow-logo.svg';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD } from '@/ui/cx';

interface NcOnboardingPendingProps {
    orgName?: string | null;
    onRefresh: () => void;
}

/**
 * Shown to NC users (non-admin) who click the Bee Flow icon while their
 * organization's admin is still working through the App Store onboarding
 * wizard. The server-side connectorJwt gate returns 403 with code
 * NC_ONBOARDING_PENDING; the SPA renders this screen until /auth/user
 * reports `ncOnboardingPending: false`, at which point the user is
 * auto-provisioned with the admin's chosen defaults and the chat opens.
 */
const NcOnboardingPending = ({ orgName, onRefresh }: NcOnboardingPendingProps) => {
    const { t } = useTranslation();
    return (
        <div className="flex h-screen items-center justify-center bg-[var(--ui-bg-app)] p-4">
            <div className="w-full max-w-md">
                <div className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-8 text-center">
                    <div className="mx-auto mb-5 size-20 overflow-hidden rounded-full">
                        <img src={beeFlowLogo} alt={t('integ.nc_onboarding_pending_bee_flow', 'Bee Flow')} className="h-full w-full object-cover" />
                    </div>
                    <div className="mb-2 flex items-center justify-center gap-2">
                        <Clock className="size-5 text-[var(--warning-ink)]" aria-hidden="true" />
                        <h2 className="m-0 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">{t('integ.nc_onboarding_pending_setup_in_progress', 'Setup in progress')}</h2>
                    </div>
                    <p className={cx('m-0 mb-6 text-[var(--ui-text-muted)]', TEXT_MD)}>
                        {t('integ.nc_onboarding_pending_your_administrator_is_finalising_the', 'Your administrator is finalising the Bee Flow configuration')}{orgName ? ` for ${orgName}` : ''}{t('integ.nc_onboarding_pending_this_usually_takes_a_couple_of_minutes', '. This usually takes a couple of minutes — your account will be ready as soon as they\'re done.')}
                    </p>
                    <Button variant="primary" icon={RefreshCw} onClick={onRefresh}>
                        {t('integ.nc_onboarding_pending_refresh', 'Refresh')}
                    </Button>
                </div>
            </div>
        </div>
    );
};

export default NcOnboardingPending;
