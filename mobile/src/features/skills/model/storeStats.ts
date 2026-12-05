/** `GET /api/skills/store-stats`: how often a skill was used, and when YOU last used it. */
export interface SkillStoreStat {
    uses: number;
    lastUsedByMeAt: string | null;
}
export type SkillStoreStats = Record<string, SkillStoreStat>;
