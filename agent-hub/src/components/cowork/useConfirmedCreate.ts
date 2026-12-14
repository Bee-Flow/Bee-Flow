import { useCallback, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { createCowork, type CoworkRequestError } from '@/api/coworkApi';
import type { CoworkPayload, CoworkTriggerPayload } from '@/api/cowork.types';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';
import { generateMessageId } from '@/utils/helpers';
import { saveErrorMessage } from './mailTrigger';

/** Every start surface should explain the same refusal in the owner's language. */
export function createError(err: unknown, t: TranslateFn, fallback?: string) {
    if ((err as CoworkRequestError)?.code === 'cowork_approval_unavailable') return t('cowork_guide.approval_failed', 'Bee cannot ask before sending right now. No assignment was created. Remove the recipients or check with your administrator.');
    return saveErrorMessage(err, t) || fallback || t('cowork.error.create_failed', 'Could not create this work');
}

/** Recovery can open the saved assignment. It must not run a new assignment's setup again. */
export class SavedAssignment extends Error {
    readonly id: string;
    constructor(id: string, message: string) {
        super(message);
        this.id = id;
    }
}

/** Reuse the same key if the server saved the assignment but its response never arrived.
 * The key belongs to this confirmation, never to the user's text or to a later assignment. */
export function useConfirmedCreate() {
    const pending = useRef<string | null>(null);
    const client = useQueryClient();
    const { t } = useTranslation();
    const clear = useCallback(() => { pending.current = null; }, []);
    const save = useCallback(async (payload: CoworkPayload | CoworkTriggerPayload) => {
        const key = pending.current ??= generateMessageId();
        try {
            const item = await createCowork(payload, key);
            if (item?.id) {
                if (pending.current === key) clear();
                return item;
            }
        } catch (reason) {
            const error = reason as CoworkRequestError | undefined;
            if (error?.code === 'cowork_already_created') {
                void client.invalidateQueries({ queryKey: ['cowork'] });
                const message = t('cowork_routines.schedule.saved', 'Bee already saved this request. Check your assignments before starting another.');
                if (error.existingId) throw new SavedAssignment(error.existingId, message);
                throw new Error(message);
            }
            if (!(reason instanceof TypeError || reason instanceof SyntaxError || (error?.status ?? 0) >= 500)) throw reason;
        }
        void client.invalidateQueries({ queryKey: ['cowork'] });
        throw new Error(t('cowork_routines.schedule.unknown', 'Check your assignments before trying again. Bee could not confirm the start.'));
    }, [client, clear, t]);
    return { save, clear };
}
