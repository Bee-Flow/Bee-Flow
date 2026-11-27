/** The approvals of automations that wait on this person, as one line to the Approvals page (Cowork and the bell drawer). */
import { CheckSquare } from 'lucide-react';
import { Button } from '@/ui/Button';
import { ListRow } from '@/ui/ListRow';
import { useTranslation } from '@/hooks/useTranslation';

export default function ApprovalsLine({ count, onOpen }: { count: number; onOpen: () => void }) {
    const { t } = useTranslation();
    const text = count === 1 ? t('assignments.approvals.one', 'One approval waits for you') : t('assignments.approvals.many', '{count} approvals wait for you', { count });
    const action = t('assignments.need.review', 'Review');
    return <ListRow icon={CheckSquare} title={text} meta={t('assignments.approvals.meta', 'Approvals')} onOpen={onOpen}
        trailing={<Button size="sm" variant="secondary" onClick={onOpen} aria-label={`${action}: ${text}`}>{action}</Button>} />;
}
