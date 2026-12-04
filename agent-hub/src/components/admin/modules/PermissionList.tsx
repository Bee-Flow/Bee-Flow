import { Check, ServerCrash, ShieldAlert } from 'lucide-react';
import { normalizePermissions, permissionCopy, splitEnvPermissions } from './permissionCopy';
import type { ModulePermission } from './permissionCopy';
import { useTranslation } from '@/hooks/useTranslation';
import { CHIP_SUCCESS, CHIP_WARNING } from '@/components/shared/adminUi';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';

interface PermissionListProps {
    permissions?: unknown;
    granted?: { list?: string[] } | null;
    diff?: string[] | null;
}

// Permission list shared by the consent dialog (pre-install review) and the
// detail drawer's Permissions tab (granted state). `granted` is the drawer's
// grantedPermissions object; `diff` marks ids that are NEW in an update.

function PermissionRow({ perm, granted, isNew }: { perm: ModulePermission; granted: boolean; isNew: boolean }) {
    const { t } = useTranslation();
    return (
        <li className="flex items-start gap-2.5 py-2" data-testid={`perm-${perm.id}`}>
            <ShieldAlert className="mt-0.5 size-4 shrink-0 text-[var(--ui-text-subtle)]" aria-hidden="true" />
            <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                    <span className={cx('font-medium text-[var(--ui-text)]', TEXT_MD)}>
                        {permissionCopy(t, perm.id)}
                    </span>
                    {isNew && (
                        <span className={CHIP_WARNING}>
                            {t('modules.permissions.new')}
                        </span>
                    )}
                    {granted && (
                        <span className={CHIP_SUCCESS}>
                            <Check className="size-3" aria-hidden="true" /> {t('modules.permissions.granted')}
                        </span>
                    )}
                </div>
                {perm.reason && (
                    <p className={cx('m-0 mt-0.5 text-[var(--ui-text-muted)]', TEXT_SM)}>{perm.reason}</p>
                )}
                <code className={cx('text-[var(--ui-text-subtle)]', TEXT_XS)}>{perm.id}</code>
            </div>
        </li>
    );
}

export default function PermissionList({ permissions, granted = null, diff = null }: PermissionListProps) {
    const { t } = useTranslation();
    const perms = normalizePermissions(permissions);
    if (perms.length === 0) {
        return <p className={cx('m-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{t('modules.permissions.none')}</p>;
    }

    const { normal, env } = splitEnvPermissions(perms);
    const grantedSet = new Set(granted?.list || []);
    const diffSet = new Set(diff || []);

    return (
        <div className="space-y-3">
            {normal.length > 0 && (
                <ul className="m-0 list-none divide-y divide-[var(--ui-border)] p-0">
                    {normal.map((p: ModulePermission) => (
                        <PermissionRow key={p.id} perm={p} granted={grantedSet.has(p.id)} isNew={diffSet.has(p.id)} />
                    ))}
                </ul>
            )}
            {env.length > 0 && (
                <div className="rounded-[var(--ui-radius-lg)] bg-[var(--ui-danger-soft)] p-3" data-testid="perm-env-section">
                    <div className={cx('flex items-center gap-1.5 font-semibold text-[var(--ui-danger)]', TEXT_MD)}>
                        <ServerCrash className="size-4" aria-hidden="true" /> {t('modules.permissions.env_section')}
                    </div>
                    <p className={cx('m-0 mt-1 text-[var(--ui-text)]', TEXT_SM)}>
                        {t('modules.permissions.env_disclaimer')}
                    </p>
                    <ul className="m-0 mt-1 list-none divide-y divide-[var(--ui-border)] p-0">
                        {env.map((p: ModulePermission) => (
                            <PermissionRow key={p.id} perm={p} granted={grantedSet.has(p.id)} isNew={diffSet.has(p.id)} />
                        ))}
                    </ul>
                </div>
            )}
        </div>
    );
}
