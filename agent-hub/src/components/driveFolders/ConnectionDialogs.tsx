// Renaming a connected folder in Bee Flow, and disconnecting it after a confirmation that says nothing changes in
// the drive itself.

import { useState } from 'react';
import ConfirmDialog from '@/components/shared/ConfirmDialog';
import Modal from '@/components/shared/Modal';
import { toast } from '@/components/shared/Toast';
import useTranslation from '@/hooks/useTranslation';
import { useDisconnectFolder, useRenameConnection, type DriveConnection } from '@/api/queries/driveFolders';
import { providerName } from './driveLook';
import { FIELD_LABEL, HINT_TEXT, PRIMARY_ACTION, SECONDARY_ACTION, TEXT_INPUT } from './driveUi';
import { driveErrorText } from './driveProblemText';

export function RenameDialog({ connection, onClose }: { connection: DriveConnection; onClose: () => void }) {
    const { t, locale } = useTranslation();
    const rename = useRenameConnection();
    const [label, setLabel] = useState(connection.label ?? '');
    const save = async () => {
        try {
            await rename.mutateAsync({ id: connection.id, label: label.trim() });
            onClose();
        } catch (err) { toast.error(driveErrorText(t, err, connection.provider, locale)); }
    };
    const footer = (
        <>
            <button type="button" className={SECONDARY_ACTION} onClick={onClose}>{t('documents_drives.cancel')}</button>
            <button type="submit" form="drive-rename" className={PRIMARY_ACTION} disabled={!label.trim() || rename.isPending}>{t('documents_drives.save')}</button>
        </>
    );
    return (
        <Modal open onClose={onClose} size="sm" title={t('documents_drives.mine.rename_title')} footer={footer}>
            <form id="drive-rename" onSubmit={(e) => { e.preventDefault(); void save(); }}>
                <label className={FIELD_LABEL} htmlFor="drive-rename-label">{t('documents_drives.label')}</label>
                <input id="drive-rename-label" className={TEXT_INPUT} value={label} maxLength={120} onChange={(e) => setLabel(e.target.value)} />
                <p className={HINT_TEXT}>{t('documents_drives.label_hint', { provider: providerName(t, connection.provider) })}</p>
            </form>
        </Modal>
    );
}

export function DisconnectDialog({ connection, onClose }: { connection: DriveConnection; onClose: () => void }) {
    const { t, locale } = useTranslation();
    const disconnect = useDisconnectFolder();
    const label = connection.label ?? t('documents_drives.mine.locked_name');
    return (
        <ConfirmDialog
            open
            title={t('documents_drives.mine.disconnect_title', { label })}
            description={t('documents_drives.mine.disconnect_body', { provider: providerName(t, connection.provider) })}
            confirmLabel={t('documents_drives.mine.disconnect_confirm')}
            destructive
            cancelLabel={t('documents_drives.cancel')}
            onCancel={onClose}
            onConfirm={async () => {
                try {
                    await disconnect.mutateAsync(connection.id);
                    onClose();
                } catch (err) { toast.error(driveErrorText(t, err, connection.provider, locale)); }
            }}
        />
    );
}
