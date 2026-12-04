import { useId, type ReactNode } from 'react';
import { CHIP, CHIP_SUCCESS, DOT_LIVE, DOT_OFF } from '@/components/mcpLibrary/ui';
import type { SsoProviderConfig, SsoProviderId, SsoProvidersState } from './useSsoProviders';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { TextField } from '@/ui/fields';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

/** A card of the provider forms: a border and the surface colour. */
export const CARD = 'rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-4';
export const LABEL = cx('mb-1 block font-medium text-[var(--ui-text)]', TEXT_MD);
export const CODE = cx('rounded-[var(--ui-radius-sm)] bg-[var(--ui-bg-subtle)] px-1.5 py-0.5 font-mono text-[var(--ui-text)]', TEXT_XS);
/** A section heading inside the provider pane (Login button, Setup instructions): 16 px semibold. */
export const SECTION_HEADING = 'm-0 text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] font-semibold text-[var(--ui-text)]';
/** The one line under a section heading. */
export const SECTION_HINT = cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM);

/** "Active" or "Not configured" chip. */
function ProviderStatus({ config }: { config: SsoProviderConfig | undefined }) {
    return (
        <span className={config?.enabled ? CHIP_SUCCESS : CHIP}>
            <span className={config?.enabled ? DOT_LIVE : DOT_OFF} aria-hidden="true" />
            {config?.enabled ? 'Active' : 'Not configured'}
        </span>
    );
}

interface ProviderHeaderProps {
    logo: ReactNode;
    title: string;
    description: string;
    config: SsoProviderConfig;
}

/** Logo (brand colours), name, one-line description and status of a provider pane. */
export function ProviderHeader({ logo, title, description, config }: ProviderHeaderProps) {
    return (
        <div className="mb-4 flex flex-wrap items-start gap-3">
            <div aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] [&>svg]:size-6">
                {logo}
            </div>
            <div className="min-w-[12rem] flex-1">
                <div className="flex flex-wrap items-center gap-2">
                    <h2 className={SECTION_HEADING}>{title}</h2>
                    <ProviderStatus config={config} />
                </div>
                <p className={cx(SECTION_HINT, 'mt-0.5')}>{description}</p>
            </div>
        </div>
    );
}

interface FieldProps {
    provider: SsoProviderId;
    sso: SsoProvidersState;
    label: ReactNode;
    placeholder: string;
}

/** The OAuth client id input. */
export function ClientIdField({ provider, sso, label, placeholder }: FieldProps) {
    const id = useId();
    return (
        <div>
            <label htmlFor={id} className={LABEL}>{label}</label>
            <TextField
                id={id}
                type="text"
                value={sso.providers[provider].clientId}
                onChange={(e) => sso.updateProviderField(provider, 'clientId', e.target.value)}
                placeholder={placeholder}
                className="w-full font-mono"
            />
        </div>
    );
}

// What the secret input shows while no secret is stored (each provider's
// console names the value differently).
const SECRET_PLACEHOLDER: Record<SsoProviderId, string> = {
    nextcloud: 'OAuth Client Secret',
    google: 'OAuth Client Secret',
    microsoft: 'Client Secret Value',
};

/** The client secret input; the stored secret is never shown, only whether one is set. */
export function ClientSecretField({ provider, sso }: Pick<FieldProps, 'provider' | 'sso'>) {
    const { t } = useTranslation();
    const { providers, secrets, setSecrets } = sso;
    const id = useId();
    return (
        <div>
            <label htmlFor={id} className={LABEL}>
                {t('admin.sso_client_secret')} {providers[provider].clientSecretSet && <span className={cx('font-normal text-[var(--ui-success)]', TEXT_SM)}>{t('admin.sso_secret_configured')}</span>}
            </label>
            <TextField
                id={id}
                type="password"
                value={secrets[provider]}
                onChange={(e) => setSecrets(prev => ({ ...prev, [provider]: e.target.value }))}
                placeholder={providers[provider].clientSecretSet ? t('admin.sso_secret_empty') : SECRET_PLACEHOLDER[provider]}
                className="w-full font-mono"
            />
        </div>
    );
}

/** The numbered setup steps for one provider. */
export function SetupInstructions({ children }: { children: ReactNode }) {
    const { t } = useTranslation();
    return (
        <section className={CARD}>
            <h3 className={cx(SECTION_HEADING, 'mb-2')}>{t('admin_security.sso_setup_title', '📋 Setup Instructions')}</h3>
            <ol className={cx('m-0 list-inside list-decimal space-y-1.5 p-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {children}
            </ol>
        </section>
    );
}

interface ProviderActionsProps {
    provider: SsoProviderId;
    sso: SsoProvidersState;
    /** The field the test needs before it can run. */
    canTest: boolean;
    testLabel: string;
}

/** Save and test/validate. */
export function ProviderActions({ provider, sso, canTest, testLabel }: ProviderActionsProps) {
    const { t } = useTranslation();
    const { saving, testing, handleSaveProvider, handleTestProvider } = sso;
    return (
        <div className="flex gap-2">
            <Button variant="primary" onClick={() => handleSaveProvider(provider)} disabled={saving[provider]}>
                {saving[provider] ? t('admin.sso_saving') : t('admin.sso_save')}
            </Button>
            <Button variant="secondary" onClick={() => handleTestProvider(provider)} disabled={testing[provider] || !canTest}>
                {testing[provider] ? t('admin.sso_testing') : testLabel}
            </Button>
        </div>
    );
}
