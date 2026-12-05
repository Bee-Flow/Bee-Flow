/** The people list sorts, searches and names things like agent-hub adoption/PeopleTable.tsx. */

import type { TranslateFn } from '@/core/i18n';
import { loadWebFunctions, webSourceText } from '@/shared/testing/webModule';

import type { AdoptionPerson } from './adoptionTypes';
import { daysSince, fInt } from './format';
import { kindLabel } from './kinds';
import { builtCount, builtLine, roleLabel, SORT_KEYS, sortPeople, statusLabel, visibleRows, type SortKey } from './people';

const FILE = 'pages/settings/usage/adoption/PeopleTable.tsx';
const t: TranslateFn = (_key, fallback, params) =>
    fallback.replace(/\{(\w+)\}/g, (_m, name: string) => String(params?.[name] ?? ''));

const web = loadWebFunctions<{
    sortPeople: (list: unknown[], key: SortKey) => unknown[];
    visibleRows: (list: unknown[], query: string, sort: SortKey) => unknown[];
    statusLabel: (s: string, t: TranslateFn) => string;
    roleLabel: (role: string, t: TranslateFn) => string;
    builtLine: (p: unknown, t: TranslateFn) => string;
}>(FILE, ['sortPeople', 'visibleRows', 'statusLabel', 'roleLabel', 'builtLine'], {
    builtCount,
    ROLE_NAMES: Object.fromEntries(
        ['org_admin', 'dpo', 'isms_auditor', 'agent_admin', 'agent_editor', 'member'].map((id) => [id, [`adoption.role_${id}`, roleLabel(id, (_k, fallback) => fallback)]]),
    ),
    kindMeta: (kind: string, tr: TranslateFn) => ({ label: kindLabel(kind, tr) }),
    fInt,
    daysSince,
});

const person = (over: Partial<AdoptionPerson>): AdoptionPerson => ({
    id: 'p', name: 'Member · AAAA', role: 'member', groups: [], lastSeenAt: null, status: 'ai_active', calls: null, cost: 0, areas: [], built: {}, ...over,
});

const people: AdoptionPerson[] = [
    person({ id: '1', name: 'Member · K7Q2', cost: 3, lastSeenAt: '2026-11-01T00:00:00Z', groups: ['Sales'], built: { agent: 2, form: 1 } }),
    person({ id: '2', name: 'Member · B1B1', cost: 9, lastSeenAt: '2026-09-01T00:00:00Z', groups: ['Support team'], status: 'dormant' }),
    person({ id: '3', name: 'Member · Z9Z9', cost: 0, lastSeenAt: null, status: 'never', built: { app: 5 } }),
    person({ id: '4', name: 'Member · A0A0', cost: 9, lastSeenAt: '2026-10-20T00:00:00Z', status: 'seen_only', groups: ['sales ops'] }),
];

describe('people list', () => {
    it('sorts like the web, by every key', () => {
        for (const key of SORT_KEYS) expect(sortPeople(people, key)).toEqual(web.sortPeople(people, key));
    });

    it('searches names and groups and sorts like the web', () => {
        for (const query of ['', 'k7q2', 'SALES', 'support', 'nobody']) {
            for (const key of SORT_KEYS) expect(visibleRows(people, query, key)).toEqual(web.visibleRows(people, query, key));
        }
    });

    it('names statuses, roles and what was built like the web', () => {
        for (const s of ['ai_active', 'seen_only', 'dormant', 'never', 'unknown'] as const) expect(statusLabel(s, t)).toBe(web.statusLabel(s, t));
        for (const role of ['org_admin', 'dpo', 'isms_auditor', 'agent_admin', 'agent_editor', 'member', 'custom_role', '']) expect(roleLabel(role, t)).toBe(web.roleLabel(role, t));
        for (const p of people) expect(builtLine(p, t)).toBe(web.builtLine(p, t));
        expect(builtCount(people[0] as AdoptionPerson)).toBe(3);
    });

    it('keeps the web’s page size and role table', () => {
        const source = webSourceText(FILE);
        expect(source).toContain('const PAGE = 25;');
        for (const id of ['org_admin', 'dpo', 'isms_auditor', 'agent_admin', 'agent_editor', 'member']) {
            expect(source).toContain(`${id}: ['adoption.role_${id}', '${roleLabel(id, t)}']`);
        }
    });
});
