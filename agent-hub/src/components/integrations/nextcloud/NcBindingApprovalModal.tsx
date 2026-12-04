import React, { useState, useEffect } from 'react';
import { ShieldCheck, AlertTriangle, Copy, Check, X } from 'lucide-react';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { ALERT_WARNING } from '@/components/shared/adminUi';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import { Checkbox } from '@/ui/fields';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { errorMessage } from '@/utils/caughtError';
import { logger } from '@/utils/logger';
import { errorBody, RefusedError } from '@/api/mutate';
import { apiRequest } from '@/api/typedRequest';

export interface PendingNcBinding {
    id: string;
    ncBaseUrl: string;
    ncInstanceId?: string;
    ncAdminUid?: string;
    ncAdminEmail?: string;
    ncVersion?: string;
    expiresAt?: string;
}

interface NcBindingApprovalModalProps {
    pending: PendingNcBinding | null;
    organizationName?: string | null;
    onResolved?: (action: 'approve' | 'deny') => void;
}

/**
 * Shown to org-admins when a Nextcloud connector is waiting to bind to
 * their existing Bee Flow org. The bootstrap on the SaaS side does NOT
 * auto-bind in this case — it parks a `pending_nc_bindings` row, and the
 * connector polls until this modal's Approve button mints the tenantKey.
 *
 * Why an explicit modal: the bootstrap caller is unauthenticated and
 * supplies the NC base URL itself, so an attacker hosting a fake NC could
 * otherwise adopt a victim's org by claiming the victim's email. The
 * authenticated approval here is the proof-of-ownership.
 */
function maskInstanceId(id: string | undefined) {
    if (!id) return '';
    if (id.length <= 16) return id;
    return `${id.slice(0, 6)}…${id.slice(-6)}`;
}

/** "Expires in 5 minutes" in the viewer's language, or that it has expired; null without a deadline. */
function expiryText(t: TranslateFn, expiresAt: string | undefined, locale: string, now: number): string | null {
    if (!expiresAt) return null;
    const ms = new Date(expiresAt).getTime() - now;
    if (!Number.isFinite(ms)) return null;
    if (ms <= 0) return t('admin_connections.nc_request_expired', 'This request has expired.');
    const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
    const mins = Math.max(1, Math.floor(ms / 60000));
    const when = mins < 60 ? rtf.format(mins, 'minute') : rtf.format(Math.floor(mins / 60), 'hour');
    return t('admin_connections.nc_request_expires', 'Expires {when}', { when });
}

const NcBindingApprovalModal = ({ pending, organizationName, onResolved }: NcBindingApprovalModalProps) => {
    const { t, resolvedLocale } = useTranslation();
    const [confirmed, setConfirmed] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [copied, setCopied] = useState(false);
    const [now, setNow] = useState(() => Date.now());

    // Tick once a minute so the "expires in" text stays accurate while the
    // user reads the screen.
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 60_000);
        return () => clearInterval(timer);
    }, []);

    if (!pending) return null;

    const expiresIn = expiryText(t, pending.expiresAt, resolvedLocale, now);
    const orgName = organizationName || t('admin_connections.nc_this_organisation', 'this organisation');

    const submit = async (action: 'approve' | 'deny') => {
        if (submitting) return;
        setSubmitting(true);
        setError(null);
        try {
            try {
                await apiRequest(action === 'approve' ? 'POST /auth/admin/nc-bindings/{id}/approve' : 'POST /auth/admin/nc-bindings/{id}/deny', { params: { id: pending.id } });
            } catch (err) {
                if (!(err instanceof RefusedError)) throw err;
                const body = errorBody(err) ?? {};
                throw new Error(body?.error || t('admin_connections.nc_request_failed', 'That did not work (HTTP {status}). Try again.', { status: err.status }));
            }
            onResolved?.(action);
        } catch (e) {
            setError(errorMessage(e) || String(e));
        } finally {
            setSubmitting(false);
        }
    };

    const copyInstanceId = async () => {
        try {
            await navigator.clipboard.writeText(pending.ncInstanceId || '');
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
        } catch (err) { logger.debug('ignore', err); }
    };

    return (
        <div className="flex h-screen items-center justify-center bg-[var(--ui-bg-app)] p-4">
            <div className="w-full max-w-lg">
                <div className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-8">
                    <div className="mb-4 flex items-center gap-3">
                        <div className="flex size-12 items-center justify-center rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)]">
                            <ShieldCheck className="size-6 text-[var(--warning-ink)]" aria-hidden="true" />
                        </div>
                        <div>
                            <h2 className="m-0 text-[length:var(--ui-text-lg)] font-semibold leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">{t('integ.nc_binding_approval_modal_confirm_nextcloud_connection', 'Confirm Nextcloud connection')}</h2>
                            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                                {t('integ.nc_binding_approval_modal_a_nextcloud_is_requesting_to_connect', 'A Nextcloud is requesting to connect to')} {orgName}.
                            </p>
                        </div>
                    </div>

                    <div className={`${ALERT_WARNING} mb-4`} role="note">
                        <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" aria-hidden="true" />
                        <div className="[line-height:1.55]">
                            {t('integ.nc_binding_approval_modal_approve_only_if_this_is', 'Approve only if this is')} <strong>{t('integ.nc_binding_approval_modal_your', 'your')}</strong> {t('integ.nc_binding_approval_modal_nextcloud_once_approved_this_nextcloud', 'Nextcloud. Once approved, this Nextcloud can read and write data on behalf of users in your organisation.')}
                        </div>
                    </div>

                    <dl className={cx('m-0 mb-4 flex flex-col gap-3', TEXT_MD)}>
                        <div>
                            <dt className={cx('font-medium text-[var(--ui-text-muted)]', TEXT_SM)}>{t('integ.nc_binding_approval_modal_nextcloud_url', 'Nextcloud URL')}</dt>
                            <dd className="m-0 break-all font-mono text-[var(--ui-text)]">{pending.ncBaseUrl}</dd>
                        </div>
                        <div>
                            <dt className={cx('font-medium text-[var(--ui-text-muted)]', TEXT_SM)}>{t('integ.nc_binding_approval_modal_instance_id', 'Instance ID')}</dt>
                            <dd className="m-0 flex items-center gap-2 font-mono text-[var(--ui-text)]">
                                <span title={pending.ncInstanceId}>{maskInstanceId(pending.ncInstanceId)}</span>
                                <Button variant="ghost" size="sm" icon={copied ? Check : Copy} onClick={copyInstanceId} className="font-sans">
                                    {copied ? t('admin_connections.copied', 'Copied') : t('admin_connections.copy', 'Copy')}
                                </Button>
                            </dd>
                            <p className={cx('m-0 mt-1 text-[var(--ui-text-muted)]', TEXT_XS)}>
                                {t('integ.nc_binding_approval_modal_verify_this_matches', 'Verify this matches')} <code>occ config:system:get instanceid</code> {t('integ.nc_binding_approval_modal_on_your_nextcloud', 'on your Nextcloud.')}
                            </p>
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                            <div>
                                <dt className={cx('font-medium text-[var(--ui-text-muted)]', TEXT_SM)}>{t('integ.nc_binding_approval_modal_nc_admin', 'NC admin')}</dt>
                                <dd className="m-0 text-[var(--ui-text)]">{pending.ncAdminUid}</dd>
                                <dd className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_XS)}>{pending.ncAdminEmail}</dd>
                            </div>
                            <div>
                                <dt className={cx('font-medium text-[var(--ui-text-muted)]', TEXT_SM)}>{t('integ.nc_binding_approval_modal_nc_version', 'NC version')}</dt>
                                <dd className="m-0 text-[var(--ui-text)]">{pending.ncVersion || t('admin_connections.nc_version_unknown', 'Unknown')}</dd>
                                {expiresIn && (
                                    <dd className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_XS)}>{expiresIn}</dd>
                                )}
                            </div>
                        </div>
                    </dl>

                    <label className="mb-4 flex cursor-pointer items-start gap-2">
                        <Checkbox
                            checked={confirmed}
                            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setConfirmed(e.target.checked)}
                            className="mt-0.5"
                        />
                        <span className={cx('text-[var(--ui-text)]', TEXT_MD)}>
                            {t('integ.nc_binding_approval_modal_i_recognise_this_nextcloud_and_want_to', 'I recognise this Nextcloud and want to connect it to')} {orgName}.
                        </span>
                    </label>

                    {error && (
                        <div className="mb-3">
                            <Banner tone="danger" message={error} />
                        </div>
                    )}

                    <div className="flex gap-3">
                        <Button variant="secondary" icon={X} className="flex-1" disabled={submitting} onClick={() => submit('deny')}>
                            {t('integ.nc_binding_approval_modal_deny', 'Deny')}
                        </Button>
                        <Button variant="primary" className="flex-1" busy={submitting} disabled={!confirmed} onClick={() => submit('approve')}>
                            {submitting ? t('admin_connections.nc_working', 'Working…') : t('admin_connections.nc_approve', 'Approve and connect')}
                        </Button>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default NcBindingApprovalModal;
