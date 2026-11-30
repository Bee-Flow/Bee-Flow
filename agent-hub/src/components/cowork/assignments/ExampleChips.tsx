/** "Start from an example": a few sentences that work in every organisation, each one tap from a filled-in description. */
import { Button } from '@/ui/Button';
import { useTranslation, type TranslateFn } from '@/hooks/useTranslation';

function examplesOf(t: TranslateFn): Array<{ id: string; label: string; sentence: string }> {
    return [
        { id: 'meetings', label: t('assignments.examples.meetings', 'Summarise last week’s meetings'),
            sentence: t('assignments.examples.meetings_text', 'Every Monday at 09:00, summarise last week’s meetings with the decisions and action items, and send it to me.') },
        { id: 'actions', label: t('assignments.examples.actions', 'Remind me of open actions'),
            sentence: t('assignments.examples.actions_text', 'Every Friday at 16:00, list my open action items from this week’s meetings and send it to me.') },
        { id: 'day', label: t('assignments.examples.day', 'Prepare my day'),
            sentence: t('assignments.examples.day_text', 'Every weekday at 08:30, give me a short overview of my meetings today and what I need for them.') },
    ];
}

export default function ExampleChips({ onPick }: { onPick: (sentence: string) => void }) {
    const { t } = useTranslation();
    return (
        <div className="flex flex-wrap gap-2" data-testid="assignment-examples">
            {examplesOf(t).map((e) => <Button key={e.id} size="sm" variant="secondary" onClick={() => onPick(e.sentence)}>{e.label}</Button>)}
        </div>
    );
}
