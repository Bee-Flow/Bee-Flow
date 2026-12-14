/** When editing a task, only the saved mailbox or an explicit replacement may start it. */
import type { MailTrigger } from '@/api/cowork.types';
import { useTranslation } from '@/hooks/useTranslation';
import { MailTriggerEditor, useMailAccess } from '../MailTriggerPanel';
import type { TaskDraft } from './coworkTaskSettingsModel';
import { META } from './taskUi';

export function useTaskMailStart(draft: TaskDraft) {
    const access = useMailAccess(draft.mail, draft.kind === 'email' && draft.mode !== 'ai');
    return { ...access, ready: draft.kind !== 'email' || (draft.mode !== 'ai' && access.ready) };
}

export function TaskMailStart({ draft, access, onChange }: {
    draft: TaskDraft; access: ReturnType<typeof useTaskMailStart>; onChange: (mail: MailTrigger) => void;
}) {
    const { t } = useTranslation();
    if (draft.mode === 'ai') return <p role="status" className={META}>{t('cowork_routines.mail.mode', 'Choose fixed steps or an agent under Uses before starting an assignment from email.')}</p>;
    return <>
        <div className="rounded-[var(--radius-md)] border border-[var(--border-subtle)]">
            <MailTriggerEditor access={access} value={draft.mail} onChange={onChange} />
        </div>
        {access.providers.length > 0 && <p className={META}>{draft.mode === 'agent'
            ? t('cowork_guide.mail_agent', 'The selected agent handles each new message using its own tools.')
            : t('cowork_guide.mail_steps', 'Check the steps and any recipients after the test. Bee follows the steps you approve for each new message.')}</p>}
    </>;
}
