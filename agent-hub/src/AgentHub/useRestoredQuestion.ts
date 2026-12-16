import { useEffect, useEffectEvent, type Dispatch, type SetStateAction } from 'react';
import { forgetUnsentQuestion, peekUnsentProject, peekUnsentQuestion } from '@/utils/unsentQuestion';
import { ncDraftSurface } from '@/utils/ncDraft';

/**
 * A question left unanswered by a reload or a failed first turn comes back in the
 * composer, once the account is known. It is let go only after it was placed there,
 * and never over text the person has already typed. A question asked in a project comes back in it.
 */
export function useRestoredQuestion(userId: string | undefined, setInput: Dispatch<SetStateAction<string>>, adoptProject?: (projectId: string) => void): void {
    const adopt = useEffectEvent((projectId: string) => adoptProject?.(projectId));
    useEffect(() => {
        if (!userId || ncDraftSurface()) return;
        const question = peekUnsentQuestion(userId);
        const projectId = peekUnsentProject(userId);
        if (question) setInput(current => current || question);
        if (question && projectId) adopt(projectId);
        forgetUnsentQuestion(userId);
    }, [userId, setInput]);
}
