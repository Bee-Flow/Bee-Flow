/**
 * Organisation encryption settings — the org admin picks the tier.
 *
 * Two things the server tells us that this screen must respect:
 *
 *   • `tierOptions[].selectable` + `blockedBy` — a tier can be blocked for two
 *     very different reasons, and they need different copy. `entitlement` is a
 *     billing answer (show an upgrade link); `readiness` is a configuration
 *     answer (show an ops note — an upgrade would not fix it).
 *
 *   • Locked tiers are still RENDERED, disabled, with the reason underneath.
 *     Hiding them is the failure mode called out in the Privacy Shield's
 *     ProcessingTab: the admin cannot tell the difference between "this product
 *     has no such option" and "your plan does not include it".
 *
 * `scope` (per-surface toggles) is deliberately absent — the server only
 * accepts it from a super-admin, so offering the control here would mean a
 * save that 403s.
 */
import { ShieldCheck, ShieldOff, KeyRound, AlertTriangle } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useOrgSettingRead } from '@/components/admin/org/useOrgSettingRead';

import EncryptExistingData from './EncryptExistingData';
import EncryptionSurfaces from './EncryptionSurfaces';
import KbEncryptedSourcesToggle from './KbEncryptedSourcesToggle';
import { EncryptionStatusLine, KeyLocationNote, RecommendManaged, type EncryptionTier } from './EncryptionStatus';
import { useStartBackfill } from '@/api/queries/encryptionBackfill';
import { useDeploymentMode } from '@/hooks/useDeploymentMode';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { messageOf } from '@/utils/caughtError';
import ChoiceCards from '@/components/shared/ChoiceCards';
import type { ChoiceCardOption } from '@/components/shared/ChoiceCards';
import { toast } from '@/components/shared/Toast';
import SaveFooter from '@/components/shared/SaveFooter';
import { ALERT_ERROR, ALERT_WARNING } from '@/components/shared/adminUi';
import { errorBody, RefusedError } from '@/api/mutate';
import { apiRequest } from '@/api/typedRequest';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';

/** One entry of `tierOptions` (server stores/encryptionAvailability.js). */
interface TierOption {
    tier: EncryptionTier;
    selectable: boolean;
    /** Why the tier is blocked; null when selectable. */
    reason?: string | null;
    /** 'entitlement' (billing), 'readiness' (configuration) or null. */
    blockedBy?: string | null;
    /** Advisory, not a blocker. */
    warningReason?: string | null;
}

/** GET /auth/organizations/:id/encryption — the fields this screen reads. */
interface EncryptionSettings {
    tier: EncryptionTier;
    entitled?: boolean;
    tierOptions?: TierOption[];
}

const TIER_ICON = { none: ShieldOff, managed: ShieldCheck, zk: KeyRound };

/** The tier cards: label and description per tier, a locked tier disabled with its reason (and the upgrade link when it is the plan). */
function tierChoiceOptions(server: EncryptionSettings | null, t: TranslateFn) {
    const meta: Record<string, { label: string; description?: string }> = {
        none: {
            label: t('admin.encryption.tier_none', 'Off'),
            description: t('admin.encryption.tier_none_desc', 'Messages are stored without content encryption.'),
        },
        managed: {
            label: t('admin.encryption.tier_managed', 'Managed'),
            description: t(
                'admin.encryption.tier_managed_desc',
                'Encrypted at rest. Your administrators can reset a password without the user losing their data.',
            ),
        },
        zk: {
            label: t('admin.encryption.tier_zk', 'Zero-knowledge'),
            description: t(
                'admin.encryption.tier_zk_desc',
                'Encrypted with each user’s own secret. Nobody — not your administrators, not Bee Flow support — can recover a user’s data if they lose their password and recovery key.',
            ),
        },
    };

    return (server?.tierOptions || []).map((opt): ChoiceCardOption<EncryptionTier> => {
        const m = meta[opt.tier] || { label: opt.tier };
        const blockedByPlan = opt.blockedBy === 'entitlement';
        return {
            value: opt.tier,
            label: m.label,
            description: m.description,
            Icon: TIER_ICON[opt.tier],
            disabled: !opt.selectable,
            badge: blockedByPlan
                ? t('license.enterprise', 'Enterprise')
                : opt.tier === 'managed' && opt.selectable ? t('admin_encryption.recommended', 'Recommended') : undefined,
            lockedNotice: !opt.selectable ? (
                <>
                    {opt.reason}
                    {blockedByPlan && (
                        <>
                            {' '}
                            <a
                                href="https://beeflow.nl/pricing"
                                target="_blank"
                                rel="noopener noreferrer"
                                className="underline"
                            >
                                {t('license.upgrade_at_beeflow', 'Upgrade at beeflow.nl')}
                            </a>
                        </>
                    )}
                </>
            ) : undefined,
        };
    });
}

/** The loaded settings, the tier picked from them, and the save. */
function useEncryptionForm(orgId: string, t: TranslateFn) {
    const { server, loading, loadError, refetch } = useOrgSettingRead<EncryptionSettings>('GET /auth/organizations/{id}/encryption', orgId);
    const [tier, setTier] = useState<EncryptionTier | null>(null);       // current selection
    const [seeded, setSeeded] = useState<EncryptionSettings | null>(null);
    if (server && server !== seeded) {
        setSeeded(server);
        setTier(server.tier);
    }
    const isDirty = !!server && tier !== server.tier;
    const [savedAt, setSavedAt] = useState<Date | null>(null);
    const [saveFailed, setSaveFailed] = useState(false);

    const save = useMutation({
        mutationFn: async (next: EncryptionTier) => {
            try {
                const res = await apiRequest('PUT /auth/organizations/{id}/encryption', { params: { id: orgId }, body: { tier: next } });
                return { refused: null as string | null, body: await res.json().catch(() => ({})) };
            } catch (err) {
                if (!(err instanceof RefusedError)) throw err;
                const body = errorBody(err) ?? {};
                return { refused: (body.message || body.error || '') as string, body: {} };
            }
        },
        onSuccess: async ({ refused, body }) => {
            if (refused !== null) {
                setSaveFailed(true);
                toast.error(refused || t('admin.encryption.save_failed', 'Could not save encryption settings'));
                return;
            }
            if (body.sessionsBusted) {
                // Everyone, including the admin doing this, has to sign in again.
                toast.info(t(
                    'admin.encryption.sessions_busted',
                    'Everyone in this organisation has been signed out. Each person must sign in again so their encryption key can be created.',
                ));
            } else {
                toast.success(t('admin.encryption.saved', 'Encryption settings saved'));
            }
            setSaveFailed(false);
            setSavedAt(new Date());
            await refetch();
        },
        onError: (err) => {
            setSaveFailed(true);
            toast.error(messageOf(err, t('admin.encryption.save_failed', 'Could not save encryption settings')));
        },
    });
    const handleSave = () => { if (server && isDirty && tier) save.mutate(tier); };
    /** Save `next` at once (the one-action switch); true when it was saved. */
    const saveTier = async (next: EncryptionTier) => {
        setTier(next);
        try { return (await save.mutateAsync(next)).refused === null; } catch { return false; }
    };
    return { server, loading, loadError, tier, setTier, isDirty, saving: save.isPending, savedAt, saveFailed, handleSave, saveTier };
}

/** Starts encrypting what was stored before, with a toast when it cannot start. */
function useEncryptExisting(orgId: string, t: TranslateFn) {
    const start = useStartBackfill(orgId);
    return async () => {
        try { await start.mutateAsync({ dryRun: false }); } catch (err) {
            toast.error(messageOf(err, t('admin.encryption.backfill_start_failed', 'Could not start the run')));
        }
    };
}

/**
 * Zero-knowledge is behind "More options": it cannot recover anyone's data, so it is not offered next to the
 * recommended level by default. It shows when it is the stored or the selected tier.
 */
function visibleOptions(options: ChoiceCardOption<EncryptionTier>[], showAll: boolean) {
    return showAll ? options : options.filter((o) => o.value !== 'zk');
}

/** The page title is the dashboard frame's (AdminPage); this is the tier block's own heading, in the sizes of SettingsGroup. */
function TierHeading() {
    const { t } = useTranslation();
    return (
        <div>
            <h2 className="text-[length:var(--ui-text-lg)] leading-[var(--ui-leading-lg)] font-semibold text-[var(--ui-text)]">
                {t('admin.encryption.choose_tier', 'Encryption level')}
            </h2>
            <p className={cx('mt-1 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {t(
                    'admin.encryption.intro',
                    'Choose how your organisation’s conversation content is stored. This affects new messages; existing messages are left exactly as they are and stay readable either way.',
                )}
            </p>
        </div>
    );
}

function ZkSignOutWarning() {
    const { t } = useTranslation();
    return (
        <div className={cx(ALERT_ERROR, 'font-medium')} role="alert">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>
                {t(
                    'admin.encryption.warn_zk_signout',
                    'Saving this will sign out everyone in the organisation, including you. Each person must sign in again so their encryption key can be created. Data can no longer be recovered by an administrator.',
                )}
            </span>
        </div>
    );
}

export default function OrgEncryptionEditor({ orgId }: { orgId: string }) {
    const { t } = useTranslation();
    const { server, loading, loadError, tier, setTier, isDirty, saving, savedAt, saveFailed, handleSave, saveTier } = useEncryptionForm(orgId, t);
    const encryptExisting = useEncryptExisting(orgId, t);
    const { isSelfHosted } = useDeploymentMode();
    const [moreOptions, setMoreOptions] = useState(false);

    // Note: this component owns its save bar rather than reporting up through
    // the shell's onStateChange — OrgInfoPanel already drives that for the org
    // form, and two writers would overwrite each other's state.

    const options = useMemo(() => tierChoiceOptions(server, t), [server, t]);

    if (loading) {
        return <div className={cx('text-[var(--ui-text-muted)]', TEXT_MD)}>{t('common.loading', 'Loading…')}</div>;
    }

    if (loadError) {
        return (
            <div className={ALERT_ERROR} role="alert">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <span>{t('admin.encryption.load_failed', 'Could not load encryption settings.')} {loadError}</span>
            </div>
        );
    }

    const selected = (server?.tierOptions || []).find(o => o.tier === tier);
    const showAll = moreOptions || server?.tier === 'zk' || tier === 'zk';
    const shown = visibleOptions(options, showAll);
    const hasZk = options.some((o) => o.value === 'zk');
    const managedSelectable = (server?.tierOptions || []).some((o) => o.tier === 'managed' && o.selectable);

    return (
        <div className="space-y-6">
            {server && <EncryptionStatusLine tier={server.tier} />}
            {server?.tier === 'none' && managedSelectable && (
                <RecommendManaged onSwitch={() => saveTier('managed')} onEncryptExisting={encryptExisting} busy={saving} />
            )}
            <TierHeading />

            <ChoiceCards
                value={tier}
                onChange={setTier}
                options={shown}
                columns={1}
                ariaLabel={t('admin.encryption.choose_tier', 'Encryption level')}
                disabled={saving}
            />

            {hasZk && !showAll && (
                <Button variant="ghost" size="sm" onClick={() => setMoreOptions(true)}>
                    {t('admin_encryption.more_options', 'More options: Zero-knowledge (no password recovery)')}
                </Button>
            )}

            {tier && <EncryptionSurfaces tier={tier} />}

            {isSelfHosted && (server?.tier === 'managed' || tier === 'managed') && <KeyLocationNote />}

            {/* Advisory, not a blocker — e.g. OPAQUE not configured for zk. */}
            {selected?.warningReason && (
                <div className={ALERT_WARNING}>
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    <span>{selected.warningReason}</span>
                </div>
            )}

            {/* Switching into zk signs everyone out — say so before they save. */}
            {isDirty && tier === 'zk' && <ZkSignOutWarning />}

            <SaveFooter
                onSave={handleSave}
                onCancel={isDirty && server ? () => setTier(server.tier) : undefined}
                saving={saving}
                dirty={isDirty}
                saveState={saving ? 'saving' : saveFailed ? 'error' : savedAt ? 'saved' : 'idle'}
                lastSavedAt={savedAt}
                onRetry={handleSave}
            />

            {/* Below the tier's own save: the backfill acts on the SAVED tier. */}
            {(server?.tier === 'managed' || server?.tier === 'zk') && (
                <EncryptExistingData orgId={orgId} dirty={isDirty} />
            )}

            <KbEncryptedSourcesToggle orgId={orgId} />
        </div>
    );
}
