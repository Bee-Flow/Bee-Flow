// The rows and notes of ServerLicensePanel that hold no state: the facts of
// the applied licence, the field for a new key and the override semantics.

import { AlertCircle } from 'lucide-react';
import React from 'react';
import { useTranslation } from '../../hooks/useTranslation';
import { SettingBlock, SettingRow } from '../shared/SettingsList';
import { ALERT_WARNING } from '../mcpLibrary/ui';
import { Button } from '@/ui/Button';
import { cx } from '@/ui/cx';
import { FIELD } from '@/ui/fields';
import { formatDate } from '@/utils/dateFormatters';
import type { TranslateFn } from '@/hooks/useTranslation';

interface LicenceFacts {
    issuer?: string;
    expiresAt?: string | null;
    billingInterval?: string;
}

/** The licence's billing period as a word in the interface's language; a period this screen does not know shows a dash. */
export function billingPeriodLabel(t: TranslateFn, interval: string | undefined): string {
    const iv = (interval || '').trim().toLowerCase();
    if (iv === 'yearly' || iv === 'annual' || iv === 'year') return t('admin_server_licence.billing_yearly', 'Yearly');
    if (iv === 'monthly' || iv === 'month') return t('admin_server_licence.billing_monthly', 'Monthly');
    return '—';
}

function daysUntil(s: string | null | undefined) {
    if (!s) return null;
    const ms = new Date(s).getTime() - Date.now();
    if (Number.isNaN(ms)) return null;
    return Math.ceil(ms / 86400000);
}

/** The expiry date with the days still left, in the singular for one day and as "today" on the last day. */
export function expiryText(t: TranslateFn, date: string, daysLeft: number | null): string {
    if (daysLeft == null || daysLeft < 0) return date;
    if (daysLeft === 0) return t('admin_server_licence.expires_today', '{date} · ends today', { date });
    if (daysLeft === 1) return t('admin_server_licence.expires_in_one_day', '{date} · 1 day left', { date });
    return t('admin_server_licence.expires_in_days', '{date} · {n} days left', { date, n: daysLeft });
}

const VALUE ='text-[length:var(--ui-text-md)] leading-[var(--ui-leading-md)] text-[var(--ui-text-muted)] md:text-right';

/** Issuer, expiry and billing of the applied server-wide licence, one row each. */
export function ServerLicenseFacts({ licence }: { licence: LicenceFacts }) {
    const { t, resolvedLocale } = useTranslation();
    const expiresAt = licence.expiresAt || null;
    const daysLeft = daysUntil(expiresAt);
    // The date in the interface's language, as the organisation's licence page writes it (license/licenseShared.ts).
    const expires = expiresAt ? formatDate(expiresAt, { locale: resolvedLocale || 'en' }) : '—';
    return (
        <>
            <SettingRow label={t('admin.server_license.issuer', 'Issuer')}>
                <div className={`${VALUE} truncate font-mono`}>{licence.issuer || '—'}</div>
            </SettingRow>
            <SettingRow label={t('admin.server_license.expires', 'Expires')}>
                <div className={VALUE}>{expiresAt ? expiryText(t, expires, daysLeft) : expires}</div>
            </SettingRow>
            <SettingRow label={t('admin.server_license.billing', 'Billing')}>
                <div className={VALUE}>{billingPeriodLabel(t, licence.billingInterval)}</div>
            </SettingRow>
        </>
    );
}

interface ServerLicenseTokenProps {
    value: string;
    onChange: (value: string) => void;
    busy: 'activate' | 'deactivate' | null;
    onCancel: () => void;
    onActivate: () => void;
}

/** The field a new licence key is pasted into, with Cancel and Activate. */
export function ServerLicenseToken({ value, onChange, busy, onCancel, onActivate }: ServerLicenseTokenProps) {
    const { t } = useTranslation();
    return (
        <SettingBlock label={t('admin.server_license.activate_confirm', 'Activate server-wide')} htmlFor="server-licence-token">
            <textarea
                id="server-licence-token"
                value={value}
                onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => onChange(e.target.value)}
                placeholder={t('admin.server_license.token_placeholder', 'Paste licence JWT or admin blob (beeflow-admin-v1.…)')}
                className={cx(FIELD, 'h-24 w-full resize-y py-2 font-mono')}
            />
            <div className="flex items-center justify-end gap-2">
                <Button variant="ghost" onClick={onCancel} disabled={!!busy}>
                    {t('common.cancel', 'Cancel')}
                </Button>
                <Button variant="primary" onClick={onActivate} disabled={!value.trim()} busy={busy === 'activate'}>
                    {busy === 'activate'
                        ? t('admin.server_license.activating', 'Activating…')
                        : t('admin.server_license.activate_confirm', 'Activate server-wide')}
                </Button>
            </div>
        </SettingBlock>
    );
}

/** What applying a server-wide licence does to every organisation. */
export function ServerLicenseWarning() {
    const { t } = useTranslation();
    return (
        <div className={ALERT_WARNING}>
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div>
                <div className="mb-1 font-semibold">
                    {t('admin.server_license.warn_title', 'Override semantics')}
                </div>
                <ul className="m-0 list-disc space-y-0.5 pl-4">
                    <li>{t('admin.server_license.warn_override', 'Every organisation on this install will resolve to the server-wide tier.')}</li>
                    <li>{t('admin.server_license.warn_per_org_hidden', 'Per-organisation activation is disabled under Admin → Organisation → Licence & usage while a server-wide licence is active.')}</li>
                    <li>{t('admin.server_license.warn_rollback', 'Per-organisation licences are preserved — deactivating restores them.')}</li>
                    <li>{t('admin.server_license.warn_tier_min', 'Community-tier licences are rejected: Community is the default floor already.')}</li>
                </ul>
            </div>
        </div>
    );
}
