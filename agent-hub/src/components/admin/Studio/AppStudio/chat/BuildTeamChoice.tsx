import { Sparkles, Users } from 'lucide-react';
import { useId } from 'react';
import useTranslation from '@/hooks/useTranslation';
import type { TeamOption } from './useTeamBuild';

interface Props {
    option: TeamOption;
    busy: boolean;
    attached: boolean;
    immediate: boolean;
}

/** Team is an explicit choice of collaborators, independent of model and
 * approval settings. Changing this choice cannot submit the form. */
export default function BuildTeamChoice({ option, busy, attached, immediate }: Props) {
    const { t } = useTranslation();
    const id = useId();
    const { selected, onSelect, description } = option;
    const hint = attached && selected
        ? t('studio_conversation.team_image', 'With an image, the assistant handles this request alone.')
        : immediate
            ? t('studio_conversation.team_direct', 'Agents can start right away and use more tokens. Choose “Plan first” to review their work plan.')
            : t('studio_conversation.team_review', 'Review the coordinator’s plan before the agents start. A team can use more tokens.');
    return (
        <div className="mb-2 min-w-0">
            <div className="studio-team-choice" role="group" aria-label={t('studio_conversation.build_with', 'Who should help?')}>
                <button type="button" aria-pressed={!selected} disabled={busy}
                    onClick={() => { if (selected) onSelect(); }}>
                    <Sparkles size={14} aria-hidden />{t('studio_conversation.solo', 'One assistant')}
                </button>
                <button type="button" aria-pressed={selected} disabled={busy || option.disabled} title={description}
                    aria-describedby={id} onClick={() => { if (!selected) onSelect(); }}>
                    <Users size={15} aria-hidden />{option.label}
                </button>
            </div>
            <p id={id} className={selected || option.disabled ? 'mt-1.5 px-1 text-xs leading-4 text-[var(--text-secondary)]' : 'sr-only'}>
                {option.disabled ? description : hint}
            </p>
        </div>
    );
}
