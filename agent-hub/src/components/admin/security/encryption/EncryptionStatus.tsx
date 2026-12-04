/**
 * The top of the encryption page: where the organisation stands, in one line,
 * and, while encryption is off, the recommended step in one action: switch to
 * Managed and (checked by default) encrypt what was stored before, so the job
 * is not left half done after the first save.
 */
import { useState } from 'react';
import { ShieldAlert, ShieldCheck } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import ConfirmDialog from '@/components/shared/ConfirmDialog';
import { ALERT_SUCCESS, ALERT_WARNING } from '@/components/shared/adminUi';
import { Button } from '@/ui/Button';
import { Checkbox } from '@/ui/fields';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';

export type EncryptionTier = 'none' | 'managed' | 'zk';

/** One plain line: is encryption on, and at which level. */
export function EncryptionStatusLine({ tier }: { tier: EncryptionTier }) {
    const { t } = useTranslation();
    if (tier === 'none') {
        return (
            <p className={cx(ALERT_WARNING, 'm-0')} role="status" data-testid="encryption-status">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{t('admin_encryption.status_off', 'Encryption is off. Messages are stored without content encryption, so anyone with access to the database can read them.')}</span>
            </p>
        );
    }
    return (
        <p className={cx(ALERT_SUCCESS, 'm-0')} role="status" data-testid="encryption-status">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
                {tier === 'zk'
                    ? t('admin_encryption.status_zk', 'Encryption is on: Zero-knowledge. New messages are stored encrypted.')
                    : t('admin_encryption.status_managed', 'Encryption is on: Managed. New messages are stored encrypted.')}
            </span>
        </p>
    );
}

interface RecommendProps {
    /** Saves the Managed tier; resolves true when it was saved. */
    onSwitch: () => Promise<boolean>;
    /** Starts encrypting what was stored before. */
    onEncryptExisting: () => Promise<void>;
    busy: boolean;
}

/** While encryption is off: Managed is recommended, and one action switches it on, existing data included. */
export function RecommendManaged({ onSwitch, onEncryptExisting, busy }: RecommendProps) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const [alsoExisting, setAlsoExisting] = useState(true);
    const confirm = async () => {
        setOpen(false);
        if (await onSwitch() && alsoExisting) await onEncryptExisting();
    };
    return (
        <div className="flex flex-col gap-2 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] bg-[var(--ui-bg-surface)] p-4">
            <p className={cx('m-0 font-medium text-[var(--ui-text)]', TEXT_MD)}>{t('admin_encryption.recommend_title', 'We recommend Managed')}</p>
            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>
                {t('admin_encryption.recommend_body', 'Messages are stored encrypted, and an administrator can still help someone who forgets their password.')}
            </p>
            <div className="pt-1">
                <Button variant="primary" icon={ShieldCheck} onClick={() => setOpen(true)} busy={busy}>
                    {t('admin_encryption.recommend_action', 'Switch to Managed')}
                </Button>
            </div>
            <ConfirmDialog
                open={open}
                title={t('admin_encryption.recommend_confirm_title', 'Switch to Managed encryption?')}
                description={(
                    <label className={cx('flex items-start gap-2 text-[var(--ui-text-muted)]', TEXT_MD)}>
                        <Checkbox className="mt-0.5" checked={alsoExisting} onChange={(e) => setAlsoExisting(e.target.checked)} />
                        <span>{t('admin_encryption.recommend_confirm_existing', 'Also encrypt what was stored before. Make a database backup first; this can take a while.')}</span>
                    </label>
                )}
                confirmLabel={t('admin_encryption.recommend_action', 'Switch to Managed')}
                cancelLabel={t('common.cancel', 'Cancel')}
                onConfirm={confirm}
                onCancel={() => setOpen(false)}
            />
        </div>
    );
}

/** Self-hosted: where the Managed key lives, so a backup without it is not mistaken for a complete one. */
export function KeyLocationNote() {
    const { t } = useTranslation();
    return (
        <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)} data-testid="encryption-key-note">
            {t('admin_encryption.key_location', 'The key is in the server setting MASTER_ENCRYPTION_KEY. Keep it with your backups: a database backup cannot be read without it.')}
        </p>
    );
}
