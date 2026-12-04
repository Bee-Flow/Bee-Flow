import { Trash2, X } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import Modal from '../../shared/Modal';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD } from '@/ui/cx';
import { IconButton } from '@/ui/IconButton';

interface RemoveModuleDialogProps {
    module: { id?: string; name: string };
    busy?: boolean;
    onCancel: () => void;
    onConfirm: () => void;
}

export default function RemoveModuleDialog({ module, busy, onCancel, onConfirm }: RemoveModuleDialogProps) {
    const { t } = useTranslation();
    return (
        <Modal
            open
            onClose={onCancel}
            size="md"
            // A removal is not something to lose to a stray click on the
            // backdrop, and mid-removal there is nothing to cancel.
            disableBackdropClose
            disableEscapeClose={busy}
            title={
                <span className="flex items-center gap-2">
                    <Trash2 className="size-4 text-[var(--ui-danger)]" aria-hidden="true" />
                    {t('modules.remove_confirm_title', { name: module.name })}
                </span>
            }
            headerActions={
                <IconButton icon={X} size="sm" label={t('modules.cancel')} onClick={onCancel} disabled={busy} />
            }
            footer={
                <>
                    <Button variant="secondary" onClick={onCancel} disabled={busy}>
                        {t('modules.cancel')}
                    </Button>
                    <Button variant="danger" icon={Trash2} onClick={onConfirm} busy={busy}>
                        {t('modules.remove_confirm_cta')}
                    </Button>
                </>
            }
        >
            <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_MD)}>
                {t('modules.remove_confirm_body')}
            </p>
        </Modal>
    );
}
