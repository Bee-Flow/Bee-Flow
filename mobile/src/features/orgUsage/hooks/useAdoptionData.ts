/**
 * The Adoption tab's reads in one place: the five reports for the chosen group,
 * the group list for the picker (never narrowed by the group), and the people
 * list, which only runs while it is on screen. A reveal the audit log could not
 * record is either a typed error or an answer that says so.
 */

import { useAdoptionAreas, useAdoptionGroups, useAdoptionPeople, useAdoptionStudio, useAdoptionSummary } from './queries';
import { AdoptionAuditUnavailableError } from '../api/adoptionEndpoints';
import type { RangePreset } from '../model/range';
import type { AdoptionSub } from '../model/tabs';

export function useAdoptionData(range: RangePreset, group: string, reveal: boolean, sub: AdoptionSub) {
    const summary = useAdoptionSummary(range, group, true);
    const areas = useAdoptionAreas(range, group, true);
    const studio = useAdoptionStudio(range, group, true);
    const groups = useAdoptionGroups(range, group, true);
    const groupOptions = useAdoptionGroups(range, '', true);
    const people = useAdoptionPeople(range, group, reveal, sub === 'people');
    const view = people.data ?? null;
    const auditFailed = reveal && (people.error instanceof AdoptionAuditUnavailableError || Boolean(view?.reveal && !view.auditRecorded));
    const partial = [summary.data, areas.data, studio.data, groups.data].some((x) => Boolean(x?.partial));
    const refetchAll = () => void Promise.all([summary.refetch(), areas.refetch(), studio.refetch(), groups.refetch()]);
    return { summary, areas, studio, groups, groupOptions, people, view, auditFailed, partial, refetchAll };
}

export type AdoptionData = ReturnType<typeof useAdoptionData>;
