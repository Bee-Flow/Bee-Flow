/**
 * Lockstep: the proposal preview against the web's chat/proposalChanges.ts,
 * pendingTables.ts and plainVocabulary.ts.
 *
 *   DIFFERENTIAL  proposalChanges / proposalFields / reviewedProposal and
 *                 hasPendingDatatableRefs run beside the web modules on
 *                 proposals built from one draft (added, removed and changed
 *                 steps, a flowlet, unticked fields); fieldPathLabel and
 *                 describeBinding over the binding kinds.
 *   TEXTUAL       the card's words for a change and the table a step writes
 *                 to (ProposalCard.tsx keeps them inline).
 */

import path from 'node:path';

import { loadWebModule, webSourceText } from '@/shared/testing/webModule';

import { describeBinding, fieldPathLabel, stepLabelsOf } from './plainVocabulary';
import { fieldKey, hasPendingDatatableRefs, proposalChanges, proposalFields, proposalView, reviewedProposal, type ProposalChange } from './proposalModel';

jest.mock('lucide-react', () => new Proxy({}, { get: (_t, name) => (name === '__esModule' ? false : String(name)) }), { virtual: true });

const CHAT = 'components/automation/Builder/chat';
const WEB_CHAT = path.resolve(__dirname, '../../../../../../agent-hub/src', CHAT);
type Def = Parameters<typeof proposalChanges>[0];
interface WebChanges {
    proposalChanges: (a: unknown, b: unknown) => ProposalChange[];
    proposalFields: (c: ProposalChange) => { path: string[]; before: unknown; after: unknown }[];
    reviewedProposal: (p: unknown, excluded: Set<string>) => unknown;
}
const web = loadWebModule<WebChanges>(`${CHAT}/proposalChanges.ts`);
const { hasPendingDatatableRefs: webPending } = loadWebModule<{ hasPendingDatatableRefs: (v: unknown) => boolean }>(`${CHAT}/pendingTables.ts`);

const t = (_key: string, fallback: string, params?: Record<string, string | number>) =>
    fallback.replace(/\{(\w+)\}/g, (_, k: string) => String(params?.[k] ?? ''));

const BASE = {
    trigger: { id: 'trg', type: 'trigger', kind: 'form' },
    steps: [
        { id: 'read', type: 'ai_step', label: 'Read the form', settings: { prompt: 'Read it', model: { tier: 'fast' } }, input: { text: { kind: 'ref', path: 'trigger.output.message' } } },
        { id: 'mail', type: 'notification', settings: { to: { kind: 'ref', path: 'trigger.output.email' }, subject: 'Hi' } },
        { id: 'gone', type: 'wait', settings: { minutes: 5 } },
    ],
    edges: [{ from: 'trg', to: 'read' }],
    layers: { sub: { title: 'Follow-up', trigger: null, steps: [{ id: 'l1', type: 'set', settings: { a: 1 } }], edges: [] } },
};

type Loose = Record<string, unknown>;

function next(): Def {
    const d = structuredClone(BASE) as unknown as Loose & { steps: Loose[]; layers: { sub: { steps: Loose[] } } };
    const read = d.steps[0] as Loose & { settings: Loose & { model: Loose } };
    const mail = d.steps[1] as Loose;
    read.settings.prompt = 'Read it twice';
    read.settings.model.tier = 'smart';
    mail.settings = { to: { kind: 'ref', path: 'steps.read.output.email' }, body: { kind: 'template', value: 'Dear {{steps.read.output.name}}' } };
    d.steps = [read, mail, { id: 'log', type: 'datatable', settings: { datatableId: 'pending:1' } }];
    (d.layers.sub.steps[0] as Loose).settings = { a: 2 };
    return d as unknown as Def;
}

describe('the changes of a proposal', () => {
    const after = next();

    it('lists the same changes and fields as the web', () => {
        const mine = proposalChanges(BASE as unknown as Def, after);
        expect(mine).toEqual(web.proposalChanges(BASE, after));
        expect(mine.map((c) => `${c.scope}:${c.id}:${c.kind}`)).toEqual([':read:changed', ':mail:changed', ':log:added', ':gone:removed', 'sub:l1:changed']);
        for (const c of mine) expect(proposalFields(c)).toEqual(web.proposalFields(c));
        expect(proposalChanges(null, null)).toEqual(web.proposalChanges(null, null));
    });

    it('puts back the unticked fields as the web does', () => {
        const changes = proposalChanges(BASE as unknown as Def, after);
        const keys = changes.flatMap((c) => proposalFields(c).map((f) => fieldKey(c, f)));
        expect(keys.length).toBeGreaterThan(4);
        for (const excluded of [new Set<string>(), new Set(keys), new Set(keys.filter((_, i) => i % 2 === 0)), new Set(['sub:l1:settings.a', ':mail:settings.body'])]) {
            const input = { definition: after, baseDefinition: BASE };
            expect(reviewedProposal(input as never, excluded)).toEqual(web.reviewedProposal(input, excluded));
        }
    });

    it('finds a staged table as the web does', () => {
        for (const v of [after, BASE, null, [{ datatableId: 'pending:12' }], { datatableId: 'pending:0' }, { x: { datatableId: 'tbl_1' } }, { datatableId: 'pending:1000' }]) {
            expect(hasPendingDatatableRefs(v)).toBe(webPending(v));
        }
    });
});

describe('the words of a change', () => {
    it('names a field as the web does', () => {
        const { fieldPathLabel: webLabel } = loadWebModule<{ fieldPathLabel: (p: string[]) => string }>(`${CHAT}/plainVocabulary.ts`);
        for (const path of [['settings', 'to'], ['input', 'from', 'emailAddress'], ['settings'], ['settings', 'model', 'tier'], []]) {
            expect(fieldPathLabel(path)).toBe(webLabel(path));
        }
    });

    it('describes the binding kinds in the web’s words', () => {
        const labels = stepLabelsOf(BASE as unknown as Def, t);
        expect(labels.get('read')).toBe('Read the form');
        expect(labels.get('trg')).toBe('How it starts');
        expect(describeBinding({ kind: 'ref', path: 'steps.read.output.email' }, labels, t)).toBe('uses Email from "Read the form"');
        expect(describeBinding({ kind: 'ref', path: 'trigger.output.message' }, labels, t)).toBe('uses Message from how it starts');
        expect(describeBinding({ kind: 'ref', path: 'steps.read.output' }, labels, t)).toBe('uses what "Read the form" gave');
        expect(describeBinding({ kind: 'literal', value: 'Hi' }, labels, t)).toBe('Hi');
        expect(describeBinding({ kind: 'literal', value: '' }, labels, t)).toBe('—');
        expect(describeBinding(undefined, labels, t)).toBe('—');
        expect(describeBinding(5, labels, t)).toBe('5');
        expect(describeBinding('plain text', labels, t)).toBe('plain text');
        // Run through Jest's own transform (the agent-hub mapping in jest.config.js): its siblings import @shared/expr.
        const webVocab = jest.requireActual<{ describeBinding: (b: unknown, l: unknown, tr: typeof t) => string; stepLabelsOf: (d: unknown, tr: typeof t) => Map<string, string> }>(`${WEB_CHAT}/plainVocabulary.ts`);
        const webLabels = webVocab.stepLabelsOf(BASE, t);
        expect([...labels]).toEqual([...webLabels]);
        for (const b of [
            { kind: 'ref', path: 'steps.read.output.email' }, { kind: 'ref', path: 'trigger.output.message' }, { kind: 'ref', path: 'steps.read.output' },
            { kind: 'ref', path: 'loop.row.name' }, { kind: 'ref', path: 'steps.nope.output.x' }, { kind: 'ref', path: 'weird' },
            { kind: 'template', value: 'Dear {{steps.read.output.name}} {{trigger.output.email}}' }, { kind: 'template', value: '' },
            { kind: 'expr', value: 'steps.read.output.score > 3' }, { kind: 'literal', value: { a: 1 } }, { other: true }, 'Hi {{steps.read.output.name}}', null, 7,
        ]) {
            expect(describeBinding(b, labels, t)).toBe(webVocab.describeBinding(b, webLabels, t));
        }
        const source = webSourceText(`${CHAT}/plainVocabulary.ts`);
        for (const en of ["'uses {field} from {source}'", "'uses what {source} gave'", "'how it starts'", "'How it starts'", "'calculated: {text}'", "'an earlier step'"]) {
            expect(source).toContain(en);
        }
    });
});

describe('the card', () => {
    const card = webSourceText(`${CHAT}/ProposalCard.tsx`);

    it('words a change and its table as the web card does', () => {
        expect(card).toContain("t(`automations.assistant.${c.kind}`, c.kind === 'added' ? 'New step' : c.kind === 'removed' ? 'Removed step' : 'Settings changed')");
        expect(card).toContain("t('automations.assistant.table_new_label', '{name} (new)', { name: used.name })");
        expect(card).toContain("t('automations.assistant.table_label', 'Table: {name}', { name })");
        expect(card).toContain('{changes.length + newTables}');
        const view = proposalView({
            id: 'r1', definition: next() as never, baseDefinition: BASE as never, title: null, description: null,
            pendingDatatables: [{ ref: 'pending:1', name: 'Log', scope: 'org', fields: [{ key: 'day', name: 'Day', type: 'date' }] }],
            usedDatatables: [{ id: 'pending:1', name: 'Log', pending: true, newlyBound: false, stepIds: ['log'] }, { id: 't9', name: 'People', pending: false, newlyBound: true, stepIds: [] }],
        }, t);
        expect(view.rows.map((r) => [r.kind, r.title, r.detail])).toEqual([
            ['changed', 'Read the form', 'Settings changed'],
            ['changed', expect.any(String), 'Settings changed'],
            ['added', expect.any(String), 'New step'],
            ['removed', expect.any(String), 'Removed step'],
            ['changed', expect.any(String), 'Follow-up · Settings changed'],
        ]);
        expect(view.rows[2]?.note).toBe('Table: Log (new)');
        expect(view.rows[1]?.fields.find((f) => f.name === 'To')).toMatchObject({ before: 'uses Email from how it starts', after: 'uses Email from "Read the form"' });
        expect(view.newTables).toEqual([{ key: 'pending:1', name: 'Log', scope: 'org', columns: ['Day · date'], unused: false }]);
        expect(view.usedTables).toEqual([{ key: 't9', name: 'People', newlyBound: true }]);
    });
});
