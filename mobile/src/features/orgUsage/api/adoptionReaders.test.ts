import {
    readAdoptionAreas,
    readAdoptionGroups,
    readAdoptionPeoplePage,
    readAdoptionStudio,
    readAdoptionSummary,
} from './adoptionReaders';

describe('adoption readers', () => {
    it('reads the summary, with a withheld split and a missing previous period', () => {
        const summary = readAdoptionSummary({
            range: { days: 30, relative: true },
            members: { total: 12, aiActive: '5', seenOnly: null, dormant: null, never: null, newInPeriod: 1, seats: { used: 12, max: 20 } },
            makers: { total: 2, newInPeriod: 0 },
            spend: { cost: '10.5', people: 5, perActiveMember: 2.1 },
            adoptionRate: 41.6,
            prev: null,
            partial: true,
        });
        expect(summary).toEqual({
            members: { total: 12, aiActive: 5, seenOnly: null, dormant: null, never: null, newInPeriod: 1, seatsMax: 20 },
            makers: { total: 2, newInPeriod: 0 },
            spend: { cost: 10.5, calls: null, people: 5, perActiveMember: 2.1 },
            adoptionRate: 41.6,
            prev: null,
            days: 30,
            partial: true,
        });
        expect(readAdoptionSummary(null)).toBeNull();
        expect(readAdoptionSummary({ range: { days: null } })?.days).toBeNull();
    });

    it('reads areas with their ledger sources and the weekly series', () => {
        const areas = readAdoptionAreas({
            areas: [{ area: 'agents', calls: 3, cost: 2, people: 4, sources: [{ source: 'agent', cost: 2 }] }, { area: 7 }],
            timeline: { weeks: [{ week: '2026-W41', complete: false, total: 5, byArea: { agents: 3, chat: '2', bad: 'x' } }] },
        });
        expect(areas?.areas[0]).toEqual({ area: 'agents', calls: 3, cost: 2, people: 4, sources: [{ source: 'agent', calls: null, cost: 2 }] });
        expect(areas?.areas[1]?.area).toBe('other');
        expect(areas?.weeks).toEqual([{ week: '2026-W41', complete: false, total: 5, byArea: { agents: 3, chat: 2 } }]);
        expect(areas?.partial).toBe(false);
    });

    it('reads the Studio kinds, a kind with no usage signal staying null', () => {
        const studio = readAdoptionStudio({
            kinds: [
                { kind: 'agent', total: 4, published: 3, makers: 2, usage: { events: 0, people: 0, label: 'conversations' }, cost: 0, deltaPct: -10 },
                { kind: 'app', total: 1, published: 1, makers: 1, usage: null, cost: null, deltaPct: null },
            ],
        });
        expect(studio?.kinds[0]?.usage).toEqual({ events: 0, people: 0, label: 'conversations' });
        expect(studio?.kinds[1]).toMatchObject({ usage: null, cost: null, deltaPct: null });
    });

    it('reads groups and the folded row, whose figures may be withheld', () => {
        const groups = readAdoptionGroups({
            groups: [{ id: 'g', name: 'Sales', source: 'entra', members: 8, aiActive: 4, adoptionRate: 50, makers: 1, cost: 3, topArea: 'chat' }, { id: 'h', name: 'X', source: 'odd' }],
            folded: { count: 3, members: 4, aiActive: null, adoptionRate: null, makers: null, cost: null, topArea: null },
        });
        expect(groups?.groups[0]?.source).toBe('entra');
        expect(groups?.groups[1]?.source).toBe('local');
        expect(groups?.folded).toEqual({ count: 3, members: 4, aiActive: null, adoptionRate: null, makers: null, cost: null, topArea: null });
        expect(readAdoptionGroups({ groups: [] })?.folded).toBeNull();
    });

    it('reads a people page with unique ids, built counts and a cursor', () => {
        const page = readAdoptionPeoplePage({
            reveal: true,
            auditRecorded: true,
            total: 30,
            nextCursor: 200,
            people: [
                { id: 'u1', name: 'Bea', role: 'member', groups: ['Sales'], lastSeenAt: '2026-11-01T00:00:00Z', status: 'ai_active', cost: 1, areas: ['chat'], built: { agent: 2, form: 'x' } },
                { name: 'Member · K7Q2', status: 'nonsense' },
            ],
        });
        expect(page?.nextCursor).toBe(200);
        expect(page?.people[0]).toMatchObject({ id: 'u1', status: 'ai_active', calls: null, built: { agent: 2 } });
        expect(page?.people[1]).toMatchObject({ id: 'p1', status: 'unknown', cost: 0 });
        expect(readAdoptionPeoplePage({ people: [] })).toMatchObject({ reveal: false, auditRecorded: false, nextCursor: null });
        // A revealed page that does not say its audit row was written is treated as unrecorded.
        expect(readAdoptionPeoplePage({ reveal: true, people: [] })?.auditRecorded).toBe(false);
        expect(readAdoptionPeoplePage({ reveal: true, auditRecorded: true, people: [] })?.auditRecorded).toBe(true);
        expect(readAdoptionPeoplePage('nope')).toBeNull();
    });
});
