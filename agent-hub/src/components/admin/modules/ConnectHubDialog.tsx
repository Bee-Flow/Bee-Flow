import { Plug, X } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import Modal from '../../shared/Modal';
import { ALERT_ERROR } from '@/components/shared/adminUi';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD } from '@/ui/cx';
import { IconButton } from '@/ui/IconButton';

interface ConnectHubDialogProps {
    mode?: 'connect' | 'disconnect';
    licensed?: boolean;
    busy?: boolean;
    error?: string | null;
    onConfirm: () => void;
    onCancel: () => void;
}

// Confirm-connect dialog. `licensed` picks the copy: a licensed install
// connects with its server licence; an unlicensed one connects with a free
// registration. Reused, with different copy, for the disconnect confirm.
export default function ConnectHubDialog({ mode = 'connect', licensed = true, busy, error, onConfirm, onCancel }: ConnectHubDialogProps) {
    const { t } = useTranslation();
    const isDisconnect = mode === 'disconnect';
    const title = isDisconnect ? t('modules.disconnect_confirm_title') : t('modules.connect_title');
    const body = isDisconnect
        ? t('modules.disconnect_confirm_body')
        : (licensed ? t('modules.connect_body') : t('modules.connect_body_unlicensed'));
    const cta = isDisconnect ? t('modules.disconnect') : t('modules.connect_cta');

    return (
        <Modal
            open
            onClose={onCancel}
            size="md"
            disableBackdropClose={busy}
            disableEscapeClose={busy}
            title={
                <span className="flex items-center gap-2">
                    <Plug className={`size-4 ${isDisconnect ? 'text-[var(--ui-danger)]' : 'text-[var(--ui-text-muted)]'}`} aria-hidden="true" />
                    {title}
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
                    <Button variant={isDisconnect ? 'danger' : 'primary'} icon={Plug} onClick={onConfirm} busy={busy}>
                        {cta}
                    </Button>
                </>
            }
        >
            <div className="space-y-3">
                <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_MD)}>{body}</p>
                {error && (
                    <div className={ALERT_ERROR} role="alert">{error}</div>
                )}
            </div>
        </Modal>
    );
}
