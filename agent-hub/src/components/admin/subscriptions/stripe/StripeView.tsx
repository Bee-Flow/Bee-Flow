import { CreditCard, Settings, Shield, Euro, ExternalLink, CheckCircle } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { StripeKeyField } from './StripeKeyField';
import { TranslateParams, useTranslation } from '@/hooks/useTranslation';
import { messageOf } from '@/utils/caughtError';
import { Button } from '@/ui/Button';
import { toast } from '@/components/shared/Toast';
import { apiJson } from '../hooks/useApi';
import { Dot } from '../ui/Badge';
import { Banner } from '../ui/Banner';
import { Card, CardHeader } from '../ui/Card';
import { Field, Select, Input } from '../ui/Input';
import ViewHeader from '../ui/ViewHeader';
import Spinner from '@/components/shared/Spinner';
import { Toggle } from '../ui/Toggle';
import { logger } from '@/utils/logger';

/** What the Stripe card shows of `GET /ai/config`: the secrets only as present or not. */
interface StripeConfig {
    hasStripeSecretKey: boolean;
    hasStripeWebhookSecret: boolean;
    stripePublishableKey: string;
    stripeEnabled: boolean;
    stripeTaxEnabled: boolean;
    stripeTaxCountry: string;
    subscriptionNotifyEmail: string;
}

export function StripeView() {
    const { t } = useTranslation();
    const TAX_COUNTRIES = [
        { value: 'NL', label: `🇳🇱 ${t('admin_subscriptions.stripe_country_nl', 'Netherlands')}` },
        { value: 'DE', label: `🇩🇪 ${t('admin_subscriptions.stripe_country_de', 'Germany')}` },
        { value: 'BE', label: `🇧🇪 ${t('admin_subscriptions.stripe_country_be', 'Belgium')}` },
        { value: 'FR', label: `🇫🇷 ${t('admin_subscriptions.stripe_country_fr', 'France')}` },
        { value: 'IE', label: `🇮🇪 ${t('admin_subscriptions.stripe_country_ie', 'Ireland')}` },
        { value: 'ES', label: `🇪🇸 ${t('admin_subscriptions.stripe_country_es', 'Spain')}` },
        { value: 'IT', label: `🇮🇹 ${t('admin_subscriptions.stripe_country_it', 'Italy')}` },
        { value: 'AT', label: `🇦🇹 ${t('admin_subscriptions.stripe_country_at', 'Austria')}` },
        { value: 'SE', label: `🇸🇪 ${t('admin_subscriptions.stripe_country_se', 'Sweden')}` },
        { value: 'FI', label: `🇫🇮 ${t('admin_subscriptions.stripe_country_fi', 'Finland')}` },
    ];
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [config, setConfig] = useState<StripeConfig>({
        hasStripeSecretKey: false,
        hasStripeWebhookSecret: false,
        stripePublishableKey: '',
        stripeEnabled: false,
        stripeTaxEnabled: false,
        stripeTaxCountry: 'NL',
        subscriptionNotifyEmail: '',
    });
    const [secretKey, setSecretKey]         = useState('');
    const [webhookSecret, setWebhookSecret] = useState('');
    const [publishableKey, setPublishableKey] = useState('');
    const [notifyEmail, setNotifyEmail]     = useState('');

    const load = async () => {
        try {
            const data = await apiJson('/ai/config');
            setConfig({
                hasStripeSecretKey:     !!data.hasStripeSecretKey,
                hasStripeWebhookSecret: !!data.hasStripeWebhookSecret,
                stripePublishableKey:   data.stripePublishableKey || '',
                stripeEnabled:          !!data.stripeEnabled,
                stripeTaxEnabled:       !!data.stripeTaxEnabled,
                stripeTaxCountry:       data.stripeTaxCountry || 'NL',
                subscriptionNotifyEmail: data.subscriptionNotifyEmail || '',
            });
            setPublishableKey(data.stripePublishableKey || '');
            setNotifyEmail(data.subscriptionNotifyEmail || '');
        } catch (e) { logger.debug('ignore', e); }
        finally { setLoading(false); }
    };

    useEffect(() => { load(); }, []);

    const saveField = async (payload: Record<string, unknown>) => {
        setSaving(true);
        try {
            await apiJson('/ai/config', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            });
            toast.success(t('admin_subscriptions.stripe_saved', 'Saved.'));
            await load();
        } catch (e) { toast.error(messageOf(e, t('admin_subscriptions.stripe_save_failed', 'Failed to save'))); }
        finally { setSaving(false); }
    };

    const deleteKey = async (keyName: string) => {
        setSaving(true);
        try {
            await apiJson(`/ai/config/key/${keyName}`, { method: 'DELETE' });
            toast.success(t('admin_subscriptions.stripe_key_removed', 'Key removed.'));
            await load();
        } catch (e) { toast.error(t('admin_subscriptions.stripe_key_remove_failed', 'Failed to remove key')); }
        finally { setSaving(false); }
    };

    if (loading) return <div className="flex justify-center py-12"><Spinner label={t('admin_subscriptions.stripe_loading', 'Loading Stripe settings…')} /></div>;

    const webhookURL = `${window.location.origin}/api/stripe/webhook`;

    return (
        <div className="max-w-2xl p-6 md:p-8">
            <ViewHeader className="mb-5"
                title={t('admin_subscriptions.stripe_title', 'Stripe payment integration')}
                description={t('admin_subscriptions.stripe_desc', 'Connect Stripe to enable subscription billing for your plans.')}
            />

            {/* Connection status */}
            <Card className="mb-6">
                <CardHeader
                    icon={Settings}
                    title={t('admin_subscriptions.stripe_status', 'Connection status')}
                    action={
                        <div className="flex items-center gap-2">
                            <span className={`text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] font-medium ${config.stripeEnabled ? 'text-[var(--ui-text)]' : 'text-[var(--ui-text-muted)]'}`}>
                                {config.stripeEnabled ? t('admin_subscriptions.stripe_enabled', 'Enabled') : t('admin_subscriptions.stripe_disabled', 'Disabled')}
                            </span>
                            <Toggle
                                checked={config.stripeEnabled}
                                disabled={!config.hasStripeSecretKey && !config.stripeEnabled}
                                onChange={v => saveField({ stripeEnabled: v })}
                            />
                        </div>
                    }
                />
                <div className="flex flex-col gap-1.5 text-[length:var(--ui-text-md)] leading-[var(--ui-leading-md)]">
                    {[
                        // nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_secret -- a translated field label or i18n key, not a credential
                        { ok: config.hasStripeSecretKey,    label: t('admin_subscriptions.stripe_secret_key', 'Secret key') },
                        { ok: !!config.stripePublishableKey, label: t('admin_subscriptions.stripe_publishable_key', 'Publishable key') },
                        // nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_secret -- a translated field label or i18n key, not a credential
                        { ok: config.hasStripeWebhookSecret, label: t('admin_subscriptions.stripe_webhook_secret', 'Webhook secret') },
                    ].map(row => (
                        <div key={row.label} className="flex items-center gap-2">
                            <Dot tone={row.ok ? 'success' : 'danger'} />
                            <span className="text-[var(--ui-text-muted)]">{row.label}</span>
                            <span className={`ml-auto font-medium ${row.ok ? 'text-[var(--ui-text)]' : 'text-[var(--ui-danger)]'}`}>
                                {row.ok ? t('admin_subscriptions.stripe_configured', 'Configured') : t('admin_subscriptions.stripe_not_configured', 'Not configured')}
                            </span>
                        </div>
                    ))}
                </div>
            </Card>

            {/* API keys */}
            <StripeViewCard t={t} config={config} secretKey={secretKey} setSecretKey={setSecretKey} saveField={saveField} deleteKey={deleteKey} saving={saving} publishableKey={publishableKey} setPublishableKey={setPublishableKey} webhookSecret={webhookSecret} setWebhookSecret={setWebhookSecret} />

            {/* Tax & Region */}
            <StripeViewCard2 t={t} config={config} saveField={saveField} TAX_COUNTRIES={TAX_COUNTRIES} />

            {/* Notifications */}
            <Card className="mb-6">
                <CardHeader
                    icon={CreditCard}
                    title={t('admin_subscriptions.stripe_notify_title', 'Subscription notifications')}
                    subtitle={t('admin_subscriptions.stripe_notify_subtitle', 'Get an email whenever a customer starts a new subscription.')}
                />
                <Field
                    label={t('admin_subscriptions.stripe_notify_label', 'Notify this email on new subscriptions')}
                    hint={t('admin_subscriptions.stripe_notify_hint', 'Leave empty to turn notifications off. One email is sent per new subscription.')}
                >
                    <div className="flex items-center gap-2 max-w-md">
                        <Input
                            type="email"
                            value={notifyEmail}
                            onChange={e => setNotifyEmail(e.target.value)}
                            placeholder="billing@yourcompany.com"
                        />
                        <Button
                            variant="secondary"
                            onClick={() => saveField({ subscriptionNotifyEmail: notifyEmail })}
                            busy={saving}
                            disabled={notifyEmail.trim() === (config.subscriptionNotifyEmail || '')}
                        >
                            {t('admin_subscriptions.stripe_save', 'Save')}
                        </Button>
                    </div>
                </Field>
            </Card>

            {/* Setup checklist */}
            <Card>
                <CardHeader title={t('admin_subscriptions.stripe_checklist', 'Setup checklist')} />
                <ol className="list-none p-0 m-0 space-y-2 text-[length:var(--ui-text-md)] leading-[var(--ui-leading-md)] text-[var(--ui-text-muted)]">
                    {[
                        { done: config.hasStripeSecretKey, label: t('admin_subscriptions.stripe_step_keys', 'Add the Secret Key and the Publishable Key from Stripe Dashboard → API keys') },
                        { done: config.hasStripeWebhookSecret, label: (
                            <>
                                {t('admin_subscriptions.stripe_step_webhook', 'Create a Webhook endpoint in Stripe Dashboard pointing to:')}{' '}
                                <code className="ml-1 rounded-[var(--ui-radius-sm)] px-1.5 py-0.5 font-mono bg-[var(--ui-bg-subtle)] text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-info)]">{webhookURL}</code>
                            </>
                        )},
                        { done: config.hasStripeWebhookSecret, label: (
                            <>
                                {t('admin_subscriptions.stripe_step_events', 'Subscribe to events:')}{' '}
                                {['checkout.session.completed','customer.subscription.updated','customer.subscription.deleted','invoice.payment_failed'].map((ev, i, arr) => (
                                    <React.Fragment key={ev}>
                                        <code className="rounded-[var(--ui-radius-sm)] bg-[var(--ui-bg-subtle)] px-1 py-0.5 font-mono text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)]">{ev}</code>{i < arr.length - 1 ? ', ' : ''}
                                    </React.Fragment>
                                ))}
                            </>
                        )},
                        { done: config.stripeEnabled, label: t('admin_subscriptions.stripe_step_enable', 'Enable Stripe payments using the toggle above') },
                        { done: false, label: t('admin_subscriptions.stripe_step_price', 'Set a price on your subscription plans in the Plans tab') },
                    ].map((item, i) => (
                        <li key={i} className="flex items-start gap-3">
                            {item.done
                                ? <CheckCircle className="mt-0.5 size-4 shrink-0 text-[var(--ui-success)]" aria-hidden="true" />
                                : <span aria-hidden="true" className="mt-0.5 size-4 shrink-0 rounded-[4px] border border-[var(--ui-border-strong)]" />}
                            <span className={item.done ? 'text-[var(--ui-text)]' : ''}>{item.label}</span>
                        </li>
                    ))}
                </ol>
            </Card>
        </div>
    );
}

function StripeViewCard2({ t, config, saveField, TAX_COUNTRIES }: { t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams | null) => string; config: StripeConfig; saveField: (payload: Record<string, unknown>) => Promise<void>; TAX_COUNTRIES: { value: string; label: string; }[]; }) {
    return <Card className="mb-6">
        <CardHeader
            icon={Euro}
            title={t('admin_subscriptions.stripe_tax_title', 'Tax & region (EU compliance)')}
            subtitle={<>{t('admin_subscriptions.stripe_tax_subtitle', 'Configure Stripe Tax for automatic VAT calculation.')}{' '}
                <a href="https://stripe.com/tax" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 font-medium text-[var(--ui-text)] underline underline-offset-2 hover:no-underline">
                    {t('admin_subscriptions.stripe_learn_more', 'Learn more')} <ExternalLink className="size-3.5" aria-hidden="true" />
                </a>
            </>} />
        <Toggle
            flat
            checked={config.stripeTaxEnabled}
            onChange={v => saveField({ stripeTaxEnabled: v })}
            label={t('admin_subscriptions.stripe_tax_enable', 'Enable Stripe Tax')}
            description={t('admin_subscriptions.stripe_tax_enable_desc', 'Automatically calculate and collect VAT on subscriptions.')} />
        {/* BFSF-250: flipping the toggle alone is not enough — prices
            synced while it was off lack tax_behavior (checkout fails
            against them) and Stripe Tax needs Dashboard registration.
            Existing subscriptions are backfilled automatically on
            enable; note the real-billing impact. */}
        <Banner tone="warning" className="mt-1">
            {t('admin_subscriptions.stripe_tax_warning', 'Enabling requires: (1) Stripe Tax activated in the Stripe Dashboard (origin address + NL VAT registration), and (2) re-syncing every plan so new Prices carry tax_behavior. Existing active subscriptions are backfilled automatically: their next invoice will include 21% BTW, so announce this to customers first.')}
        </Banner>
        <div className="mt-3">
            <Field label={t('admin_subscriptions.stripe_nexus', 'Tax nexus country')} hint={t('admin_subscriptions.stripe_nexus_hint', 'where your business is registered for VAT')}>
                <Select
                    value={config.stripeTaxCountry}
                    onChange={e => saveField({ stripeTaxCountry: e.target.value })}
                    className="max-w-xs"
                >
                    {TAX_COUNTRIES.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
                </Select>
            </Field>
        </div>
    </Card>;
}

function StripeViewCard({ t, config, secretKey, setSecretKey, saveField, deleteKey, saving, publishableKey, setPublishableKey, webhookSecret, setWebhookSecret }: { t: (key: string | undefined, fallbackOrParams?: string | TranslateParams, params?: TranslateParams | null) => string; config: StripeConfig; secretKey: string; setSecretKey: React.Dispatch<React.SetStateAction<string>>; saveField: (payload: Record<string, unknown>) => Promise<void>; deleteKey: (keyName: string) => Promise<void>; saving: boolean; publishableKey: string; setPublishableKey: React.Dispatch<React.SetStateAction<string>>; webhookSecret: string; setWebhookSecret: React.Dispatch<React.SetStateAction<string>>; }) {
    return <Card className="mb-6">
        <CardHeader
            icon={Shield}
            /* nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_api_key -- a translated field label or i18n key, not a credential */
            title={t('admin_subscriptions.stripe_api_keys', 'API keys')}
            subtitle={<>{t('admin_subscriptions.stripe_get_keys', 'Get your keys from the')}{' '}
                <a href="https://dashboard.stripe.com/apikeys" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 font-medium text-[var(--ui-text)] underline underline-offset-2 hover:no-underline">
                    {t('admin_subscriptions.stripe_dashboard', 'Stripe Dashboard')} <ExternalLink className="size-3.5" aria-hidden="true" />
                </a>
            </>} />
        <StripeKeyField
            /* nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_secret -- a translated field label or i18n key, not a credential */
            label={t('admin_subscriptions.stripe_secret_key', 'Secret key')}
            type="password"
            configured={config.hasStripeSecretKey}
            placeholderConfigured="••••••••••••••••••"
            /* nosemgrep: ajinabraham.njsscan.generic.hardcoded_secrets.node_secret -- a translated field label or i18n key, not a credential */
            placeholderEmpty={t('admin_subscriptions.stripe_secret_ph', 'sk_live_… or sk_test_…')}
            value={secretKey}
            onChange={setSecretKey}
            onSave={() => { saveField({ stripeSecretKey: secretKey }); setSecretKey(''); } }
            onClear={() => deleteKey('stripe_secret_key')}
            busy={saving} />
        <StripeKeyField
            label={t('admin_subscriptions.stripe_publishable_key', 'Publishable key')}
            type="text"
            configured={!!config.stripePublishableKey}
            placeholderConfigured={t('admin_subscriptions.stripe_publishable_ph', 'pk_live_… or pk_test_…')}
            placeholderEmpty={t('admin_subscriptions.stripe_publishable_ph', 'pk_live_… or pk_test_…')}
            value={publishableKey}
            onChange={setPublishableKey}
            onSave={() => saveField({ stripePublishableKey: publishableKey })}
            busy={saving} />
        <StripeKeyField
            label={t('admin_subscriptions.stripe_webhook_signing', 'Webhook signing secret')}
            type="password"
            configured={config.hasStripeWebhookSecret}
            placeholderConfigured="••••••••••••••••••"
            placeholderEmpty="whsec_…"
            value={webhookSecret}
            onChange={setWebhookSecret}
            onSave={() => { saveField({ stripeWebhookSecret: webhookSecret }); setWebhookSecret(''); } }
            onClear={() => deleteKey('stripe_webhook_secret')}
            busy={saving} />
    </Card>;
}
