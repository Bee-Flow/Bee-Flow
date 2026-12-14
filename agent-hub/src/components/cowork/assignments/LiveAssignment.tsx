import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { CoworkPayload, CoworkTriggerPayload } from '@/api/cowork.types';
import { useTranslation } from '@/hooks/useTranslation';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import { messageOf } from '@/utils/caughtError';
import { isClockPayload } from '../coworkConfirmModel';
import { useStartGuard } from '../useStartGuard';
import { SavedAssignment, useConfirmedCreate } from '../useConfirmedCreate';
import StartSummary from './StartSummary';
import { PANEL } from './assignmentUi';

/** A workspace without a dry run gets a final, explicit choice to enable the schedule. */
export default function LiveAssignment({ payload, onBack, onCreated }: {
    payload: CoworkPayload | CoworkTriggerPayload; onBack: () => void; onCreated: (id: string) => void;
}) {
    const { t } = useTranslation();
    const client = useQueryClient();
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const clock = isClockPayload(payload);
    const now = clock && payload.startNow;
    const guard = useStartGuard(payload);
    const { save } = useConfirmedCreate();
    const recipients = payload.setup?.sendsTo?.filter(address => address !== 'me') ?? [];
    const start = async () => {
        if (busy || !guard.check()) return;
        setBusy(true);
        setError('');
        try {
            const item = await save(payload);
            void client.invalidateQueries({ queryKey: ['cowork'] });
            onCreated(item.id);
        } catch (reason) {
            if (reason instanceof SavedAssignment) return onCreated(reason.id);
            setError(messageOf(reason, t('cowork.error.create_failed', 'Could not create this work')));
            setBusy(false);
        }
    };
    return <section className={`${PANEL} flex flex-col gap-4 p-4 sm:p-6`}>
        <h2 tabIndex={-1} className="m-0 font-semibold outline-none">{t('cowork_routines.schedule.confirm', 'Confirm start')}</h2>
        <StartSummary payload={payload} expired={!!guard.warning} />
        <Banner tone="warning" message={clock
            ? t('cowork_guide.live', 'There is no test run. Once you start the assignment, Bee can make changes and send messages.')
            : t('cowork_guide.mail_live', 'Once you turn this on, a new message can start the agent without a test.')} />
        {recipients.length > 0 && <p className="m-0 [overflow-wrap:anywhere]">{t('cowork_guide.automatic', 'Automatic delivery to {who}', {who: recipients.join(', ')})}</p>}
        {error && <Banner tone="danger" message={error} />}
        {guard.warning && <Banner tone="danger" message={guard.warning} />}
        <div className="cowork-wizard-actions">
            <Button variant="secondary" disabled={busy} onClick={onBack}>{t('assignments.back', 'Back')}</Button>
            <Button variant="primary" busy={busy} disabled={!!guard.warning} onClick={start}>{now ? t('cowork_guide.run_now', 'Run now') : t('assignments.turn_on', 'Turn on')}</Button>
        </div>
    </section>;
}
