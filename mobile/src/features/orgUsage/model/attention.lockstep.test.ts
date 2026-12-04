/** The attention card runs beside agent-hub overview/attention.ts on one input. */

import type { TranslateFn } from '@/core/i18n';
import { loadWebModule } from '@/shared/testing/webModule';

import type { AdoptionStudio, AdoptionSummary } from './adoptionTypes';
import { attentionRows, type AttentionRow, type ModelCost } from './attention';
import { fInt, fMoney, isUnknownModel } from './format';
import { kindLabel, usageNoun } from './kinds';

interface WebModelRow {
    model: string | null;
    calls: number;
    estimated_cost: number;
}

const web = loadWebModule<{
    attentionRows: (input: {
        adoption: { summary: unknown; studio: unknown } | null;
        models: WebModelRow[];
        isCustomerView: boolean;
        currency: string;
        t: TranslateFn;
    }) => AttentionRow[];
}>('pages/settings/usage/overview/attention.ts', {
    fMoney,
    fInt,
    kindMeta: (kind: string, t: TranslateFn) => ({ label: kindLabel(kind, t) }),
    usageNoun,
    costOf: (row: WebModelRow) => Number(row.estimated_cost ?? 0),
    isUnknownModel,
});

const t: TranslateFn = (_key, fallback, params) =>
    fallback.replace(/\{(\w+)\}/g, (_m, name: string) => String(params?.[name] ?? ''));

const summary = (dormant: number | null): AdoptionSummary => ({
    members: { total: 12, aiActive: 5, seenOnly: 3, dormant, never: 1, newInPeriod: 1, seatsMax: 20 },
    makers: { total: 2, newInPeriod: 0 },
    spend: { cost: 10, calls: 100, people: 5, perActiveMember: 2 },
    adoptionRate: 41.6,
    prev: null,
    days: 30,
    partial: false,
});

const studio: AdoptionStudio = {
    partial: false,
    kinds: [
        { kind: 'agent', total: 4, published: 3, makers: 2, usage: { events: 0, people: 0, label: 'conversations' }, cost: 0, deltaPct: null },
        { kind: 'form', total: 2, published: 2, makers: 1, usage: { events: 4, people: 2, label: 'submissions' }, cost: null, deltaPct: null },
        { kind: 'app', total: 1, published: 1, makers: 1, usage: null, cost: null, deltaPct: null },
        { kind: 'automation', total: 3, published: 1, makers: 1, usage: { events: 0, people: 0, label: 'runs' }, cost: 0, deltaPct: null },
        { kind: 'skill', total: 3, published: 1, makers: 1, usage: { events: 0, people: 0, label: 'activations' }, cost: 0, deltaPct: null },
        { kind: 'kb', total: 3, published: 1, makers: 1, usage: { events: 0, people: 0, label: 'runs' }, cost: 0, deltaPct: null },
    ],
};

const models: ModelCost[] = [
    { model: 'gpt-5', calls: 90, cost: 8 },
    { model: '', calls: 4, cost: 0.4 },
    { model: null, calls: 2, cost: 0.2 },
    { model: 'unknown', calls: 1, cost: 0.1 },
];

describe('attention rows', () => {
    const cases: [string, AdoptionSummary | null, AdoptionStudio | null, ModelCost[], boolean][] = [
        ['everything', summary(2), studio, models, false],
        ['one dormant seat, one unknown call', summary(1), null, [{ model: 'Unknown', calls: 1, cost: 0.2 }], false],
        ['nothing to say', summary(0), { partial: false, kinds: [] }, [{ model: 'gpt-5', calls: 3, cost: 1 }], false],
        ['the customer view leaves models out', summary(3), studio, models, true],
        ['no adoption at all', null, null, models, false],
    ];
    it.each(cases)('says the same as the web: %s', (_name, s, st, ms, customer) => {
        const mine = attentionRows({ summary: s, studio: st, models: ms, isCustomerView: customer, currency: '€', t });
        const theirs = web.attentionRows({
            adoption: s || st ? { summary: s, studio: st } : null,
            models: ms.map((m) => ({ model: m.model, calls: m.calls, estimated_cost: m.cost })),
            isCustomerView: customer,
            currency: '€',
            t,
        });
        expect(mine).toEqual(theirs);
    });
});
