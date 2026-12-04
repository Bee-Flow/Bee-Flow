import { ShieldCheck, X } from 'lucide-react';
import { normalizePermissions } from './permissionCopy';
import type { ModulePermission } from './permissionCopy';
import PermissionList from './PermissionList';
import { useTranslation } from '@/hooks/useTranslation';
import Modal from '../../shared/Modal';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD } from '@/ui/cx';
import { IconButton } from '@/ui/IconButton';

interface PermissionConsentDialogProps {
    module?: { id?: string; name?: string } | null;
    permissions?: unknown;
    mode?: 'install' | 'update';
    diff?: string[] | null;
    busy?: boolean;
    onAccept: (acceptedIds: string[]) => void;
    onCancel: () => void;
}

// mv2 permission consent. Opens when an install/update/sideload fails with
// consent_required; Accept re-fires the action with acceptedPermissions set to
// exactly the ids shown here. `diff` (update mode) marks which ids are new
// relative to the already-granted set.
export default function PermissionConsentDialog({ module, permissions, mode = 'install', diff = null, busy = false, onAccept, onCancel }: PermissionConsentDialogProps) {
    const { t } = useTranslation();
    const perms = normalizePermissions(permissions);
    const title = mode === 'update'
        ? t('modules.consent_title_update', { name: module?.name || module?.id || '' })
        : t('modules.consent_title_install', { name: module?.name || module?.id || '' });

    return (
        <Modal
            open
            onClose={onCancel}
            size="lg"
            data-testid="permission-consent-dialog"
            // Granting permissions is a decision, not something to dismiss by
            // clicking past it.
            disableBackdropClose
            disableEscapeClose={busy}
            // Opened from inside the sideload dialog, which is itself a modal.
            zIndex={60}
            title={
                <span className="flex items-center gap-2">
                    <ShieldCheck className="size-4 text-[var(--ui-text-muted)]" aria-hidden="true" />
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
                    <Button
                        variant="primary"
                        icon={ShieldCheck}
                        busy={busy}
                        onClick={() => onAccept(perms.map((p: ModulePermission) => p.id))}
                        disabled={perms.length === 0}
                        data-testid="consent-accept"
                    >
                        {t('modules.consent_accept')}
                    </Button>
                </>
            }
        >
            <div className="space-y-3">
                <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_MD)}>
                    {t('modules.consent_body')}
                </p>
                <div className="max-h-72 overflow-y-auto pr-1">
                    <PermissionList permissions={perms} diff={diff} />
                </div>
            </div>
        </Modal>
    );
}
