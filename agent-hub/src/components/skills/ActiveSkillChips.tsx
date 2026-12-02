import { useMemo } from 'react';
import { useSkills } from '../../hooks/useSkills';
import type { SkillRecord, SkillRecordsHook } from './SkillCard';
import useTranslation from '../../hooks/useTranslation';
import ComposerPill from '../chat/ComposerPill';

interface ActiveSkillsPillProps {
    activeSkillIds?: string[];
    attachedSkillIds?: string[];
    compact?: boolean;
}

/** The skills that apply to the next message, by name: the agent's own first, then the ones on for this chat. */
function useActiveSkillNames(activeSkillIds: string[], attachedSkillIds: string[]): string[] {
    const { skills } = useSkills() as SkillRecordsHook;
    return useMemo(() => {
        const byId = new Map<string, SkillRecord>(skills.map((s: SkillRecord): [string, SkillRecord] => [s.id, s]));
        const ids = [...new Set([...attachedSkillIds, ...activeSkillIds])];
        return ids.flatMap((id) => { const s = byId.get(id); return s ? [s.name] : []; });
    }, [activeSkillIds, attachedSkillIds, skills]);
}

/**
 * One quiet pill under the box, beside "Web search on": how many skills apply to the next message, with their names
 * on hover. A statement, not a control: skills are chosen (and switched off) under + → Skills.
 */
export default function ActiveSkillsPill({ activeSkillIds = [], attachedSkillIds = [], compact = false }: ActiveSkillsPillProps) {
    const { t } = useTranslation();
    const names = useActiveSkillNames(activeSkillIds, attachedSkillIds);
    if (names.length === 0) return null;
    const label = names.length === 1
        ? t('chat_state.skills_chip_one', '1 skill on')
        : t('chat_state.skills_chip_many', '{count} skills on', { count: names.length });
    return (
        <ComposerPill
            kind="skill"
            label={label}
            testId="composer-pill-skills"
            compact={compact}
            title={t('chat_state.skills_chip_hint', 'Skills on: {names}. Change them under +.', { names: names.join(', ') })}
        />
    );
}
