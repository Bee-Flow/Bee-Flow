import { useState } from 'react';
import { Pause, Play } from 'lucide-react';
import type { CoworkItem } from '@/api/cowork.types';
import { useCoworkItemActions } from '@/api/coworkTask';
import { useTranslation } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { Dialog } from '@/ui/Dialog';
import { waitsForSteps } from '@/utils/coworkTaskState';
import { startsByItself, switchRefusal, type TaskStatus } from '../coworkTaskStatus';
import { whenLine } from '../coworkOverviewModel';
import { nextRunLine } from '../coworkSchedule';
import { useRefreshAt } from '../useStartGuard';

interface Props {
    item: CoworkItem;
    status: TaskStatus;
    onDone: (message: string) => void;
}

export function canSwitch(item: CoworkItem, status: TaskStatus, now = Date.now()) {
    if (waitsForSteps(item) || item.lastStatus === 'needs_reauth') return false;
    if (status === 'scheduled') return item.isActive === true;
    if (status !== 'paused' || item.isActive !== false || item.inactiveReason !== 'owner') return false;
    return startsByItself(item) || (!!item.nextRunAt && Date.parse(item.nextRunAt) > now && !item.runCount && !item.lastRunAt);
}

/** Pause explicitly. A second click cannot restart it. Even on another tab, only an owner's pause is resumable here. */
function SwitchButton({ item, status, onDone }: Props) {
    const { t, locale } = useTranslation();
    const [confirm, setConfirm] = useState(false);
    const { change } = useCoworkItemActions(item.id);
    const resume = status === 'paused';
    const expires = confirm && item.nextRunAt;
    const refresh = useRefreshAt(expires ? Date.parse(expires) : null);
    const expired = !canSwitch(item, status);
    const next = confirm && nextRunLine(item, t, locale);
    const title = item.title || t('assignments.untitled', 'Untitled assignment');
    const label = resume ? t('cowork_routines.home.paused_label', 'Resume “{title}”', { title })
        : t('cowork_guide.pause', 'Pause “{title}”', { title });
    const apply = async () => {
        if (change.isPending) return;
        if (!canSwitch(item, status)) { refresh(); return; }
        onDone('');
        try {
            await change.mutateAsync(resume ? { isActive: true, resumeFrom: 'owner' } : { isActive: false });
            onDone(resume ? t('cowork_routines.home.resumed', '“{title}” is back on.', { title })
                : t('cowork_routines.home.paused', '“{title}” is paused.', { title }));
        } catch (error) {
            onDone(switchRefusal(error, t) ?? (resume ? t('cowork_routines.home.resume_failed', 'Could not resume this assignment. Check its settings.')
                : t('cowork_guide.pause_failed', 'Could not pause this assignment. Try again.')));
        } finally {
            setConfirm(false);
        }
    };
    return <>
        <Button className="cowork-schedule-switch" size="sm" variant="ghost" icon={resume ? Play : Pause} busy={change.isPending}
            onClick={() => resume ? setConfirm(true) : void apply()} aria-label={label} data-testid="assignment-switch">
            {resume ? t('cowork_task.action.resume', 'Resume') : t('cowork_task.action.pause', 'Pause')}
        </Button>
        {confirm && resume && <Dialog open onClose={() => setConfirm(false)} title={t('cowork_routines.home.resume_check', 'Resume “{title}”?', { title })}
            description={whenLine({ ...item, isActive: true }, t, false, locale)}
            primary={{ label: t('cowork_task.action.resume', 'Resume'), disabled: expired, busy: change.isPending, onClick: () => { void apply(); } }}>
            {expired ? <span role="alert">{t('cowork_home_flow.when.past', 'That moment has passed. Choose a later date or time.')}</span>
                : next ? t('cowork_task.when.next_run', 'Next run: {when}', { when: next })
                : item.nextRunAt && t('cowork_routines.home.skip', 'Bee skips missed runs and resumes at the next scheduled time.')}
        </Dialog>}
    </>;
}

export default function ScheduleSwitch(props: Props) {
    return canSwitch(props.item, props.status) ? <SwitchButton key={props.status} {...props} /> : null;
}
