// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { planReveal, queueBehind, revealEndsAfterMs } from './revealQueue';

const DEF = { screens: [{ id: 'scr_a' }, { id: 'scr_b' }] };

describe('planReveal', () => {
    it('deals cells 1.2 s apart in the server\'s order, screens aside as chapter breaks', () => {
        const diff = { addedIds: new Set(['cmp_1', 'cmp_2', 'scr_b', 'cmp_3']) };
        const plan = planReveal({ diff, definition: DEF, hintIds: ['cmp_3', 'cmp_1'] });
        expect(plan.screens).toEqual(['scr_b']);
        expect(plan.ids, 'hinted ids first in hint order, the rest in diff order').toEqual(['cmp_3', 'cmp_1', 'cmp_2']);
        expect([...plan.delays.entries()]).toEqual([['cmp_3', 0], ['cmp_1', 1200], ['cmp_2', 2400]]);
        expect(plan.animate).toBe(true);
        expect(revealEndsAfterMs(plan)).toBe(3600);
    });

    it('reduced motion keeps the ids and drops every delay', () => {
        const plan = planReveal({ diff: { addedIds: new Set(['cmp_1', 'cmp_2']) }, definition: DEF, reducedMotion: true });
        expect(plan.ids).toEqual(['cmp_1', 'cmp_2']);
        expect(plan.delays.size).toBe(0);
        expect(plan.animate).toBe(false);
        expect(revealEndsAfterMs(plan)).toBe(1200);
    });

    it('nothing added → an empty plan; a big burst compresses to the 15 s budget', () => {
        expect(planReveal({ diff: { addedIds: new Set() }, definition: DEF })).toEqual({ ids: [], screens: [], delays: new Map(), animate: false });
        const many = new Set(Array.from({ length: 31 }, (_, i) => `cmp_${i}`));
        const plan = planReveal({ diff: { addedIds: many }, definition: DEF });
        expect(plan.delays.get('cmp_30')).toBe(15000);
        expect(plan.delays.get('cmp_1')).toBe(500);
    });
});

describe('planReveal — only what has a cell takes a slot', () => {
    it('gives sections and actions no slot of their own', () => {
        const def = { screens: [{ id: 'scr_a', sections: [{ id: 'sec_1', children: [] }] }], actions: { act_1: {} } };
        const diff = { addedIds: new Set(['sec_1', 'cmp_1', 'act_1', 'cmp_2']) };
        const plan = planReveal({ diff, definition: def as never });
        expect(plan.ids).toEqual(['cmp_1', 'cmp_2']);
        expect([...plan.delays.entries()]).toEqual([['cmp_1', 0], ['cmp_2', 1200]]);
    });

    it('a draft that adds only a section deals nothing', () => {
        const def = { screens: [{ id: 'scr_a', sections: [{ id: 'sec_1', children: [] }] }] };
        expect(planReveal({ diff: { addedIds: new Set(['sec_1']) }, definition: def as never }).ids).toEqual([]);
    });
});

describe('queueBehind', () => {
    const first = planReveal({ diff: { addedIds: new Set(['a', 'b', 'c']) }, definition: DEF });   // departs at 0, 1200, 2400
    const second = () => planReveal({ diff: { addedIds: new Set(['d', 'e']) }, definition: DEF }); // 0, 1200

    it('a draft arriving mid-burst starts one step after the last card of the earlier one', () => {
        // 1 s into a burst whose last card departs at 2.4 s: the next one is due at 3.6 s, i.e. in 2.6 s.
        const queued = queueBehind(second(), { plan: first, at: 10_000 }, 11_000);
        expect([...queued.delays.entries()]).toEqual([['d', 2600], ['e', 3800]]);
        expect(queued.ids).toEqual(['d', 'e']);
    });

    it('a burst that has already finished leaves the next plan alone', () => {
        const plan = second();
        expect(queueBehind(plan, { plan: first, at: 10_000 }, 20_000)).toBe(plan);
        expect(queueBehind(plan, null)).toBe(plan);
    });

    it('chains: a third draft queues behind the second, which already waits', () => {
        const queuedSecond = queueBehind(second(), { plan: first, at: 10_000 }, 11_000);
        const third = planReveal({ diff: { addedIds: new Set(['f']) }, definition: DEF });
        // The second departs its last card at 11 s + 3.8 s = 14.8 s; the third is due 1.2 s after that.
        expect(queueBehind(third, { plan: queuedSecond, at: 11_000 }, 11_500).delays.get('f')).toBe(4500);
    });

    it('caps the backlog so the film never trails the build by more than a burst budget', () => {
        const long = planReveal({ diff: { addedIds: new Set(Array.from({ length: 31 }, (_, i) => `x${i}`)) }, definition: DEF });
        expect(queueBehind(second(), { plan: long, at: 0 }, 0).delays.get('d')).toBe(15000);
    });

    it('leaves reduced motion alone, which has no delays to shift', () => {
        const still = planReveal({ diff: { addedIds: new Set(['d']) }, definition: DEF, reducedMotion: true });
        expect(queueBehind(still, { plan: first, at: 10_000 }, 10_100)).toBe(still);
    });
});
