/**
 * Under the strict publication policy (`block`): asks the other builders of the app to acknowledge
 * these lines of a data model save, the table panel's own save or a restore. The save is named by
 * the model it saves (server: appStudio/goLive/modelGate.mts modelSubject).
 */
import toast from '@/components/shared/Toast';
import type { TranslateFn } from '@/hooks/useTranslation';
import { messageOf } from '@/utils/caughtError';

import { goLiveApi } from '../tests/goLiveApi';

export async function askAboutSave(appId: string, keys: string[], model: Record<string, unknown> | undefined, t: TranslateFn): Promise<void> {
    try {
        await goLiveApi.askSecondPerson(appId, keys, model);
        toast.success(t('studio_tests.golive_ask_sent', 'The other builders of this app are asked to acknowledge.'));
    } catch (err) {
        toast.error(messageOf(err, t('studio_tests.golive_ask_failed', 'Could not ask a second person.')));
    }
}
