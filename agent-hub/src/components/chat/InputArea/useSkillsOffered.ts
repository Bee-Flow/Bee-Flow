// Whether the composer has any skill to offer: a "Skills" row over an empty list is a dead end. The same list the
// Skills popover reads (one cached query), with the same rule for skills that work only through an agent.
import { useSkillsQuery } from '@/api/queries/skills';

export function useSkillsOffered(enabled: boolean, attachedSkillIds: readonly string[], sessionSkillCount: number): boolean {
    const skills = useSkillsQuery(enabled);
    if (!enabled) return false;
    if (attachedSkillIds.length > 0 || sessionSkillCount > 0) return true;
    return (skills.data ?? []).some((s) => s.agentOnly !== true);
}
