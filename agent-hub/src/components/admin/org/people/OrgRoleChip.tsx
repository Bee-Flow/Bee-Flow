import { useTranslation } from '@/hooks/useTranslation';
import { CHIP } from '@/components/shared/adminUi';
import { orgRoleLabel } from './orgRoleLabel';

/**
 * A person's (or a group's, or an invitation's) organisation role as one quiet
 * theme chip, translated: the same words in the People list, the member rows,
 * the groups and the invitations.
 */
export default function OrgRoleChip({ role, label }: { role: string | null | undefined; /** The words to show when the role is custom (its label from the catalogue). */ label?: string }) {
    const { t } = useTranslation();
    return <span className={CHIP} data-testid="people-role">{label || orgRoleLabel(t, role)}</span>;
}
