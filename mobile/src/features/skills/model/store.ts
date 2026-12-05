/**
 * The Skill store's reading of the skill list: which skills a tab shows and
 * in what order. Pure, so the tab rules are tested without a screen.
 *
 *   popular    most used first (GET /api/skills/store-stats `uses`), the top 12
 *   lastused   the ones YOU used, most recent first
 *   favorites  the ones you marked (per browser, scopedStorage)
 *   all        A to Z
 *   cat:<name> one category (the owner's free-text label)
 *
 * The rows are what `GET /api/skills` answers: only skills this account may
 * see (its own, shared with the organisation or one of its groups).
 */
import {
    storeSkills as webStoreSkills,
    isDynamic as webIsDynamic,
    type StoreFilter,
    type StoreSkill as WebStoreSkill,
} from '../mirror/skillStoreModel';

export type { SkillStoreStat, SkillStoreStats } from './storeStats';
export { categoryTab, type StoreFilter } from '../mirror/skillStoreModel';

/** The fields of a skill the store reads; the rows are `GET /api/skills` answers. */
export interface StoreSkill {
    id: string;
    name?: string;
    description?: string;
    userId?: string;
    category?: string | null;
    dynamicActivation?: boolean;
    automationId?: string | null;
    agentOnly?: boolean;
    canEdit?: boolean;
}

/** The skills a tab shows, in its order (the web's rules). */
export const storeSkills = (skills: readonly StoreSkill[], filter: StoreFilter): StoreSkill[] =>
    webStoreSkills(skills as readonly WebStoreSkill[], filter);

export const isDynamic = (s: StoreSkill): boolean => webIsDynamic(s as WebStoreSkill);
