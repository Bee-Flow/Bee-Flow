/**
 * The Adoption people list: its sort, search and "not yet active" filter, and
 * the words for a person's status, role and what they built. Ported from
 * agent-hub adoption/PeopleTable.tsx; `people.lockstep.test.ts` runs both.
 */

import type { TranslateFn } from '@/core/i18n';

import type { AdoptionPerson, PersonStatus } from './adoptionTypes';
import { fInt } from './format';
import { kindLabel } from './kinds';

export type SortKey = 'cost' | 'seen' | 'built' | 'name';
export const SORT_KEYS: readonly SortKey[] = ['cost', 'seen', 'built', 'name'];

/** How many rows the list shows before "Show more". */
export const PEOPLE_PAGE_SIZE = 25;

export function statusLabel(status: PersonStatus, t: TranslateFn): string {
    if (status === 'ai_active') return t('adoption.status_ai_active', 'AI-active');
    if (status === 'seen_only') return t('adoption.status_seen_only', 'Signed in only');
    if (status === 'dormant') return t('adoption.status_dormant', 'Dormant > 30 d');
    if (status === 'never') return t('adoption.status_never', 'Never signed in');
    return '—';
}

/** The built-in org roles (server/config/orgRoles.json) and their names. */
const ROLE_NAMES: Readonly<Record<string, readonly [string, string]>> = {
    org_admin: ['adoption.role_org_admin', 'Organisation admin'],
    dpo: ['adoption.role_dpo', 'Data protection officer'],
    isms_auditor: ['adoption.role_isms_auditor', 'ISMS auditor'],
    agent_admin: ['adoption.role_agent_admin', 'Agent admin'],
    agent_editor: ['adoption.role_agent_editor', 'Agent editor'],
    member: ['adoption.role_member', 'Member'],
};

/** An org role id as its name; a custom role keeps its id. */
export function roleLabel(role: string, t: TranslateFn): string {
    const entry = Object.hasOwn(ROLE_NAMES, role) ? ROLE_NAMES[role] : undefined;
    if (entry) return t(entry[0], entry[1]);
    return role || '—';
}

export const builtCount = (p: AdoptionPerson): number => Object.values(p.built).reduce((s, n) => s + (Number(n) || 0), 0);

export function sortPeople(list: readonly AdoptionPerson[], key: SortKey): AdoptionPerson[] {
    const out = [...list];
    if (key === 'cost') out.sort((a, b) => b.cost - a.cost);
    if (key === 'seen') out.sort((a, b) => (a.lastSeenAt ? Date.parse(a.lastSeenAt) : 0) - (b.lastSeenAt ? Date.parse(b.lastSeenAt) : 0));
    if (key === 'built') out.sort((a, b) => builtCount(b) - builtCount(a));
    if (key === 'name') out.sort((a, b) => a.name.localeCompare(b.name));
    return out;
}

export function visibleRows(list: readonly AdoptionPerson[], query: string, sort: SortKey): AdoptionPerson[] {
    const q = query.trim().toLowerCase();
    const hit = (p: AdoptionPerson) => !q || p.name.toLowerCase().includes(q) || p.groups.some((g) => g.toLowerCase().includes(q));
    return sortPeople(list.filter(hit), sort);
}

/** "3 Agents · 1 Forms", or a dash when they built nothing. */
export function builtLine(p: AdoptionPerson, t: TranslateFn): string {
    const parts = Object.entries(p.built)
        .filter(([, n]) => n > 0)
        .map(([k, n]) => `${fInt(n)} ${kindLabel(k, t)}`);
    return parts.length ? parts.join(' · ') : '—';
}
