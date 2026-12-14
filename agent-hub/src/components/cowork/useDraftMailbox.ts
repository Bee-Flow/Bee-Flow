import { useMayListAgents } from '@/authedApp/useMayListAgents';
import type { MailTrigger } from '@/api/cowork.types';
import { useCoworkCatalog } from './coworkExampleAccess';
import { useMailAccess } from './MailTriggerPanel';

/** This template saves a reply in the original Outlook conversation. General mail tasks can still use Gmail. */
export function useDraftMailbox(trigger: MailTrigger | null = null) {
    const mayList = useMayListAgents();
    const catalog = useCoworkCatalog(mayList);
    const allowed = mayList && catalog.readOnly === false && catalog.apps.some(a => a.id === 'outlook');
    const access = useMailAccess(trigger, mayList, allowed ? ['msgraph'] : []);
    return {
        ...access,
        ready: access.ready && !catalog.checking,
        refresh: () => { access.refresh(); catalog.refresh(); },
    };
}
