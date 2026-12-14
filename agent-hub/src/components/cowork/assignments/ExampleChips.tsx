import { CalendarDays, Inbox, ListChecks, NotebookPen, ClipboardList, Users } from 'lucide-react';
import { Button } from '@/ui/Button';
import { useTranslation } from '@/hooks/useTranslation';
import { mailApps, useCoworkCatalog } from '../coworkExampleAccess';

/** No connection is assumed. The fallbacks can be completed using just the text in the assignment. */
export function useStartExamples(manual = false) {
    const { t } = useTranslation();
    const { apps } = useCoworkCatalog(true);
    const calendar = apps.some(a => ['google-calendar', 'ms-calendar', 'nextcloud-calendar'].includes(a.id));
    const meetings = apps.some(a => a.id === 'fireflies');
    const inbox = apps.some(a => mailApps.has(a.id));
    return [
        calendar ? { icon: CalendarDays, short: t('cowork_routines.home.day', 'My day'), label: t('assignments.examples.day', 'Prepare my day'),
            example: t('cowork_home.start_example', 'Every weekday at 09:00, list my meetings of the day and what I should prepare') }
            : { icon: ClipboardList, short: t('cowork_routines.home.checklist', 'Checklist'), label: t('cowork_guide.checklist', 'Make a checklist'),
                example: t('cowork_guide.checklist_text', 'Make a short checklist for welcoming a new colleague. Group it by what to do before, during and after their first day.') },
        manual && meetings ? { icon: Users, short: t('cowork_routines.home.meeting', 'Meetings'), label: t('assignments.examples.meetings', 'Summarise last week’s meetings'),
            example: t('assignments.examples.meetings_text', 'Every Monday at 09:00, summarise last week’s meetings with the decisions and action items, and send it to me.') }
            : inbox ? { icon: Inbox, short: t('cowork_routines.home.inbox', 'Inbox'), label: t('cowork_guide.inbox', 'Summarise my inbox'),
                example: t('cowork_guide.inbox_text', 'Summarise today’s unread emails and list the ones I need to answer. Leave the emails as they are.') }
                : { icon: NotebookPen, short: t('cowork_routines.home.agenda', 'Agenda'), label: t('cowork_routines.home.agenda_example', 'Draft an agenda'),
                    example: t('cowork_guide.agenda_text', 'Write an agenda for a 30-minute team meeting about progress, decisions and next steps. Keep the result here.') },
        { icon: ListChecks, short: t('cowork_routines.home.reminder', 'Reminder'), label: t('cowork_guide.reminder', 'Set a reminder'),
            example: t('cowork_guide.reminder_text', 'Every Friday at 16:00, remind me to submit my hours and plan next week.') },
    ];
}

export default function ExampleChips({ onPick }: { onPick: (sentence: string) => void }) {
    const examples = useStartExamples(true);
    return (
        <div className="cowork-wizard-examples flex flex-wrap gap-2" data-testid="assignment-examples">
            {examples.map(({ icon: Icon, label, example }) => <Button key={label} size="sm" variant="secondary" onClick={() => onPick(example)}>
                <Icon size={15} strokeWidth={1.7} aria-hidden="true" />{label}
            </Button>)}
        </div>
    );
}
