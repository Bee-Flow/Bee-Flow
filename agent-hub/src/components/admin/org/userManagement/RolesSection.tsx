import { Edit2, Tag, Trash2 } from 'lucide-react';
import type { AdminRole } from './types';
import { AddButton, EntityList, EntityRow, EntitySectionIntro, RowAction } from './EntityRows';
import { useTranslation } from '@/hooks/useTranslation';

export interface RolesSectionProps {
    roles: AdminRole[];
    onAddRole: () => void;
    onEditRole: (role: AdminRole) => void;
    onDeleteRole: (roleId: string) => void;
}

export default function RolesSection({ roles, onAddRole, onEditRole, onDeleteRole }: RolesSectionProps) {
    const { t } = useTranslation();
    return (
        <div>
            {/* The page (Roles & permissions) and its Roles tab name the section; the hint and the add action stay. */}
            <EntitySectionIntro
                description={t('admin_org.roles_section_subtitle', 'Define role templates with permissions')}
                action={<AddButton onClick={onAddRole} icon={Tag}>{t('admin_org.roles_section_add', 'Add Role')}</AddButton>}
            />
            <EntityList>
                {roles.map(role => (
                    <EntityRow
                        key={role.id}
                        icon={<Tag className="h-4 w-4" />}
                        title={role.name}
                        description={role.description}
                        chips={role.permissions}
                        actions={<>
                            <RowAction label={`${t('common.edit', 'Edit')} ${role.name}`} onClick={() => onEditRole(role)} icon={Edit2} />
                            {role.id !== 'admin' && role.id !== 'user' && <RowAction label={`${t('common.delete', 'Delete')} ${role.name}`} onClick={() => onDeleteRole(role.id)} icon={Trash2} />}
                        </>}
                    />
                ))}
            </EntityList>
        </div>
    );
}
