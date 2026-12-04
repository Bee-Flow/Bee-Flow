import { Key } from 'lucide-react';
import type { AdminPermission } from './types';
import { EntityList, EntityRow, EntitySectionIntro } from './EntityRows';
import { useTranslation } from '@/hooks/useTranslation';
import { cx, TEXT_XS } from '@/ui/cx';

export interface PermissionsSectionProps {
    permissions: AdminPermission[];
}

export default function PermissionsSection({ permissions }: PermissionsSectionProps) {
    const { t } = useTranslation();
    return (
        <div>
            {/* The page (Roles & permissions) and its Permissions tab name the section; the hint stays. */}
            <EntitySectionIntro
                description={t('admin_org.permissions_section_subtitle', 'Available permissions for roles and groups')}
            />
            <EntityList>
                {permissions.map(perm => (
                    <EntityRow
                        key={perm.id}
                        icon={<Key className="h-4 w-4" />}
                        title={perm.name}
                        description={perm.description}
                        actions={<code className={cx('rounded-[var(--ui-radius-sm)] bg-[var(--ui-bg-subtle)] px-2 py-1 text-[var(--ui-text-muted)]', TEXT_XS)}>{perm.id}</code>}
                    />
                ))}
            </EntityList>
        </div>
    );
}
