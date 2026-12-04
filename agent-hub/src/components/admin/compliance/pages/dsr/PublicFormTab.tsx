/**
 * DSR → "Public form" tab: the facts about the intake form a data subject
 * reaches without an account — its URL (copyable), the rate limit, the
 * identity link in the acknowledgement e-mail. Read-only; the DPO contact
 * and auto-acknowledge live in the settings section.
 */
import { useState } from 'react';
import { ArrowUpRight, BadgeCheck, Check, Copy, Globe, Settings2, ShieldCheck, Timer } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { logger } from '@/utils/logger';
import { Button, BUTTON_VARIANT_CLASSES } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_MD } from '@/ui/cx';

/** The public route App.jsx mounts before any auth handling. */
const PUBLIC_DSR_PATH = '/privacy/requests';

/** `settings.public_dsr_url` when the org has one, else this origin + the public path. */
export function publicDsrUrl(settings: { public_dsr_url?: unknown; dsr_public_url?: unknown } | null | undefined, origin?: string | null): string {
    const own = settings?.public_dsr_url || settings?.dsr_public_url;
    if (own && typeof own === 'string') return own;
    const base = origin ?? (typeof window !== 'undefined' ? window.location.origin : '');
    return `${base}${PUBLIC_DSR_PATH}`;
}

const CARD = 'rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-4 flex flex-col gap-3';
/** "View form" opens the public page: a link drawn as a secondary kit button. */
const LINK_BUTTON = cx(
    'inline-flex items-center gap-2 whitespace-nowrap h-[var(--ui-height-control)] px-4 rounded-[var(--ui-radius-md)] font-medium transition-colors',
    BUTTON_VARIANT_CLASSES.secondary, TEXT_MD, FOCUS_RING,
);

async function copyText(text: string): Promise<boolean> {
    try {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(text);
            return true;
        }
    } catch (err) { logger.debug('fall through', err); }
    return false;
}

interface PublicFormTabProps {
    publicUrl?: string | null;
    onOpenSettings?: () => void;
    onCopied?: (ok: boolean) => void;
    testId?: string;
}

export default function PublicFormTab({ publicUrl, onOpenSettings, onCopied, testId = 'dsr-public-form' }: PublicFormTabProps) {
    const { t } = useTranslation();
    const [copied, setCopied] = useState(false);
    const url = publicUrl || publicDsrUrl(null);

    const copy = async () => {
        const ok = await copyText(url);
        setCopied(ok);
        onCopied?.(ok);
        if (ok) setTimeout(() => setCopied(false), 1500);
    };

    return (
        <div className={cx('flex flex-col gap-4 max-w-[720px]', TEXT_MD)} data-testid={testId}>
            <div className={CARD}>
                <div className="flex items-center gap-2">
                    <Globe aria-hidden="true" className="size-4 [color:var(--kind-compliance)]" />
                    <h2 className="m-0 font-semibold text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] text-[var(--ui-text)]">{t('compliance.dsr_pf_title', 'Public request form')}</h2>
                </div>
                <p className="m-0 text-[var(--ui-text-muted)]">
                    {t('compliance.dsr_pf_intro', 'Data subjects submit requests here without an account. Link it from your privacy notice; every submission starts the one-month clock at receipt.')}
                </p>
                <div className="flex items-center gap-2 flex-wrap">
                    <code className="font-mono text-[length:var(--ui-text-sm)] px-3 py-2 rounded-[var(--ui-radius-md)] bg-[var(--ui-bg-subtle)] text-[var(--ui-text)] truncate max-w-full" data-testid={`${testId}-url`}>{url}</code>
                    <Button variant="secondary" icon={copied ? Check : Copy} onClick={copy} data-testid={`${testId}-copy`} aria-live="polite">
                        {copied ? t('common.copied', 'Copied to clipboard') : t('common.copy', 'Copy')}
                    </Button>
                    <a href={url} target="_blank" rel="noopener noreferrer" className={LINK_BUTTON} data-testid={`${testId}-open`}>
                        {t('compliance.dsr_view_form', 'View form')}<ArrowUpRight className="size-4" aria-hidden="true" />
                    </a>
                </div>
            </div>

            <div className={CARD}>
                <dl className="m-0 grid grid-cols-[18px_1fr] gap-x-3 gap-y-4">
                    <Timer aria-hidden="true" className="size-4 text-[var(--ui-text-subtle)] mt-0.5" />
                    <div>
                        <dt className="font-medium">{t('compliance.dsr_pf_rate_title', 'Rate-limited')}</dt>
                        <dd className="m-0 text-[var(--ui-text-muted)]">{t('compliance.dsr_pf_rate_body', 'Five submissions per hour per IP address; the status check is limited too. The organisation is resolved from the e-mail address, so the form needs no login.')}</dd>
                    </div>
                    <BadgeCheck aria-hidden="true" className="size-4 text-[var(--ui-text-subtle)] mt-0.5" />
                    <div>
                        <dt className="font-medium">{t('compliance.dsr_pf_identity_title', 'Identity via e-mail link')}</dt>
                        <dd className="m-0 text-[var(--ui-text-muted)]">{t('compliance.dsr_pf_identity_body', 'The acknowledgement e-mail carries a single-use link (valid 7 days). Clicking it marks the request "identity confirmed" — nothing is sent to the address before that.')}</dd>
                    </div>
                    <ShieldCheck aria-hidden="true" className="size-4 mt-0.5 [color:var(--kind-compliance)]" />
                    <div>
                        <dt className="font-medium">{t('compliance.dsr_pf_privacy_title', 'What the form stores')}</dt>
                        <dd className="m-0 text-[var(--ui-text-muted)]">{t('compliance.dsr_pf_privacy_body', 'E-mail address, kind of request and the free-text note. The register shows the address masked; the full address is visible only to the DPO and the handler.')}</dd>
                    </div>
                </dl>
            </div>

            {onOpenSettings && (
                <Button variant="ghost" icon={Settings2} onClick={onOpenSettings} className="self-start" data-testid={`${testId}-settings`}>
                    {t('compliance.dsr_pf_settings_link', 'DPO contact and acknowledgement e-mail → Settings')}
                </Button>
            )}
        </div>
    );
}
