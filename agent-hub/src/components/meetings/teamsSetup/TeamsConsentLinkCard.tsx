import { Copy, ExternalLink, KeyRound } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import useCopyToClipboard from '@/hooks/useCopyToClipboard';
import { useCreateTeamsConsentLink } from '@/api/queries/teamsSetup';
import { messageOf } from '@/utils/caughtError';
import { codeText, fixText, fixerText } from './checkText';
import type { ConsentUnavailableReason } from './types';
import { BUTTON_VARIANT_CLASSES, Button } from '@/ui/Button';
import { TextField } from '@/ui/fields';
import { FOCUS_RING, TEXT_SM, cx } from '@/ui/cx';

/** A link that opens the approval page, drawn as the kit's small secondary button (it navigates, so it stays an <a>). */
const LINK_BUTTON = cx('inline-flex h-[var(--ui-height-control-sm)] items-center gap-2 rounded-[var(--ui-radius-md)] px-3 font-medium transition-colors', TEXT_SM, FOCUS_RING, BUTTON_VARIANT_CLASSES.secondary);

/** What to do when no link can be made, per reason (the same remediations as the org.consent_link check). */
const REASON_FIX: Record<ConsentUnavailableReason, string> = {
    tenant_unknown: 'teams_setup.fix.sign_in_with_microsoft_or_set_tenant',
    tenant_consumers: 'teams_setup.fix.tenant_not_consumers',
    app_not_configured: 'teams_setup.fix.configure_app_registration',
};

/**
 * The approval (admin consent) link for the organisation's Microsoft tenant (POST
 * /api/teams-setup/org/consent-link), with why it is needed in the org admin's words. The
 * org admin opens it as an Entra administrator or forwards it to one. The server remembers the request in this browser's session, so the
 * answer is only recorded when it comes back here within the time shown.
 */
/** No link can be made: why, what to do, and that it is the platform administrator's to fix. */
function LinkUnavailable({ reason }: { reason: ConsentUnavailableReason }) {
    const { t } = useTranslation();
    const fix = fixText(t, REASON_FIX[reason]);
    return (
        <div role="alert" className="mt-3 rounded-[var(--ui-radius-lg)] bg-[var(--ui-warning-soft)] px-4 py-3 text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)]">
            <p className="font-medium text-[var(--ui-warning)]">{t('teams_setup.consent.unavailable')}</p>
            <p className="text-[var(--ui-text)]">{codeText(t, reason, {})}</p>
            {fix && <p className="mt-1 text-[var(--ui-text-muted)]">{fix}</p>}
            {/* Every reason is the platform administrator's (the org.consent_link check says the same). */}
            <p className="mt-0.5 text-[length:var(--ui-text-xs)] leading-[var(--ui-leading-xs)] text-[var(--ui-text-muted)]">
                <span className="font-medium">{t('teams_setup.ui.who_fixes')}:</span> {fixerText(t, 'platform_admin')}
            </p>
        </div>
    );
}

/** The link itself: to open, to copy, and until when its answer is recorded. */
function LinkReady({ url, expiresAt }: { url: string; expiresAt: string }) {
    const { t } = useTranslation();
    const { copy, copied } = useCopyToClipboard();
    const expiresMs = Date.parse(expiresAt);
    return (
        <div className="mt-3 flex flex-col gap-2">
            <TextField
                type="text" readOnly value={url} aria-label={t('teams_setup.consent.approval_title')}
                onFocus={(e) => e.currentTarget.select()}
                className="w-full font-mono"
            />
            <div className="flex flex-wrap items-center gap-2">
                <a href={url} target="_blank" rel="noopener noreferrer" className={LINK_BUTTON}>
                    <ExternalLink className="size-4" aria-hidden="true" />{t('teams_setup.consent.open')}
                </a>
                <Button variant="secondary" size="sm" icon={Copy} onClick={() => { void copy(url); }}>
                    {copied ? t('teams_setup.consent.copied') : t('teams_setup.consent.copy')}
                </Button>
            </div>
            {Number.isFinite(expiresMs) && (
                <p className="text-[length:var(--ui-text-xs)] leading-[var(--ui-leading-xs)] text-[var(--ui-text-muted)]">{t('teams_setup.consent.expires', { time: new Date(expiresMs).toLocaleTimeString() })}</p>
            )}
        </div>
    );
}

interface TeamsConsentLinkCardProps {
    /** Drawn inside the card of the way it belongs to (the setup guide): no box of its own. */
    embedded?: boolean;
}

export default function TeamsConsentLinkCard({ embedded = false }: TeamsConsentLinkCardProps) {
    const { t } = useTranslation();
    const create = useCreateTeamsConsentLink();
    const link = create.data;
    const busy = create.isPending;
    // Inside a card of the setup guide the title sits under that card's own heading.
    const Title = embedded ? 'h6' : 'h4';

    return (
        <div className={embedded ? '' : 'rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] px-5 py-4'} data-testid="teams-consent-link">
            <div className="flex items-center gap-2 mb-1">
                <KeyRound className="size-4 text-[var(--ui-text-muted)]" aria-hidden="true" />
                <Title className="m-0 text-[length:var(--ui-text-md)] leading-[var(--ui-leading-md)] font-semibold text-[var(--ui-text)]">{t('teams_setup.consent.approval_title')}</Title>
            </div>
            <p className="text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]">{t('teams_setup.consent.approval_intro')}</p>
            <ul className="mt-2 list-disc pl-5 text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-text-muted)]">
                <li>{t('teams_setup.consent.roles_delegated')}</li>
                <li>{t('teams_setup.consent.roles_application')}</li>
            </ul>

            {!link?.available && (
                <Button variant="secondary" size="sm" busy={busy} onClick={() => create.mutate()} className="mt-3">
                    {busy ? t('teams_setup.consent.creating') : t('teams_setup.consent.create')}
                </Button>
            )}

            {create.isError && (
                <p role="alert" className="mt-2 text-[length:var(--ui-text-sm)] leading-[var(--ui-leading-sm)] text-[var(--ui-danger)]">{messageOf(create.error, t('teams_setup.consent.unavailable'))}</p>
            )}

            {link && !link.available && <LinkUnavailable reason={link.reason} />}

            {link?.available && <LinkReady url={link.url} expiresAt={link.expiresAt} />}
        </div>
    );
}
