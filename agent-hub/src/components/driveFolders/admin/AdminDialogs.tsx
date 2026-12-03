// The two confirmations of the administrator's screen: removing a shared location, and the kill switch that says
// exactly what happens (the provider off, every connection removed, nothing touched in the drive). Both confirm with
// the app's danger button, as every destructive question does.

import { useState } from 'react';
import ConfirmDialog from '@/components/shared/ConfirmDialog';
import Modal from '@/components/shared/Modal';
import useTranslation from '@/hooks/useTranslation';
import type { DriveProvider } from '@/api/queries/driveFolders';
import type { AdminLocation } from '@/api/queries/drivePolicy';
import { providerName } from '../driveLook';
import { Button } from '@/ui/Button';

interface RemoveProps { provider: DriveProvider; location: AdminLocation; onConfirm: () => Promise<void>; onCancel: () => void }

export function RemoveLocationDialog({ provider, location, onConfirm, onCancel }: RemoveProps) {
    const { t } = useTranslation();
    return (
        <ConfirmDialog
            open
            title={t('documents_drives.admin.remove_title', { label: location.label })}
            description={t('documents_drives.admin.remove_body', { count: location.connectedPeople, provider: providerName(t, provider) })}
            confirmLabel={t('documents_drives.admin.remove_confirm')}
            destructive
            cancelLabel={t('documents_drives.cancel')}
            onConfirm={onConfirm}
            onCancel={onCancel}
        />
    );
}

interface KillProps { provider: DriveProvider; onConfirm: () => Promise<void>; onCancel: () => void }

export function KillSwitchDialog({ provider, onConfirm, onCancel }: KillProps) {
    const { t } = useTranslation();
    const [busy, setBusy] = useState(false);
    const name = providerName(t, provider);
    const confirm = async () => {
        setBusy(true);
        try { await onConfirm(); } finally { setBusy(false); }
    };
    const footer = (
        <>
            <Button variant="secondary" disabled={busy} onClick={onCancel}>{t('documents_drives.cancel')}</Button>
            <Button variant="danger" busy={busy} onClick={() => void confirm()} data-testid="drive-kill-confirm">{t('documents_drives.admin.kill_button')}</Button>
        </>
    );
    return (
        <Modal open role="alertdialog" onClose={() => { if (!busy) onCancel(); }} size="md" title={t('documents_drives.admin.kill_title', { provider: name })} footer={footer}>
            <ul className="m-0 flex list-disc flex-col gap-1.5 pl-5 text-[13.5px] leading-snug text-[var(--text-primary)]">
                <li>{t('documents_drives.admin.kill_off', { provider: name })}</li>
                <li>{t('documents_drives.admin.kill_removed', { provider: name })}</li>
                <li>{t('documents_drives.admin.kill_untouched', { provider: name })}</li>
                <li>{t('documents_drives.admin.kill_kept')}</li>
            </ul>
        </Modal>
    );
}
