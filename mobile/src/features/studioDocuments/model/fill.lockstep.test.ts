/**
 * Pinned to the web's fill-in form, run beside it (differential): reading the
 * document and every route's answer (api/templateFillApi.ts,
 * templateFillTeamApi.ts), what a field sends and where the filling stands
 * (chat/MessageItem/templateFillModel.ts), who is asked and the next step
 * (documents/fill/projectFillModel.ts), and which documents an answer filled
 * in (chat/MessageItem/templateFillResults.ts).
 */

import { loadWebModule } from '@/shared/testing/webModule';

import { calculatedValue, localProgress, wireValue } from './fill';
import { templateFillRefs, type FillToolStep } from './fillRefs';
import { askedOfMe, colleaguesOf, fieldHints, guideStep, nameFor, type GuideInput } from './fillTeam';
import { fillDocumentOf, isOpenRequest, progressOf, teamOf, type FillTeam } from '../api/fillReaders';
import type { ProjectPeople } from '../api/templateFill';

type Fn = (...args: never[]) => unknown;
const noop = () => undefined;
const webTeam = loadWebModule<{ teamOf: Fn; isOpenRequest: Fn; fieldOf: Fn }>('api/templateFillShape.ts');
const webApi = loadWebModule<{ fillDocumentOf: Fn; progressOf: Fn }>('api/templateFillApi.ts', {
    apiJson: noop,
    downloadFilledDocument: noop,
    filingApi: {},
    fillTeamApi: {},
    teamOf: webTeam.teamOf,
    fieldOf: webTeam.fieldOf,
});
const webModel = loadWebModule<{ wireValue: Fn; localProgress: Fn; calculatedValue: Fn }>('components/chat/MessageItem/templateFillModel.ts');
const webPeople = loadWebModule<{ colleaguesOf: Fn; nameFor: Fn; fieldHints: Fn; askedOfMe: Fn; guideStep: Fn }>('components/documents/fill/projectFillModel.ts', {
    isOpenRequest: webTeam.isOpenRequest,
});
const webRefs = loadWebModule<{ templateFillRefs: Fn }>('components/chat/MessageItem/templateFillResults.ts');
const call = (fn: Fn, ...args: unknown[]) => (fn as (...a: unknown[]) => unknown)(...args);

const SETTINGS = {
    sampleValues: { client: 'ACME', lines: [{ amount: '12,5' }, { amount: 3 }, { amount: '' }], note: 'old' },
    templateFill: { finishedAt: '2026-11-01T10:00:00Z' },
    filledBy: { client: { userId: 'u2', at: 'x', via: 'ai' } },
    valueRequests: [
        { id: 'r1', fields: ['vat', 'note'], assigneeId: 'me', requestedBy: 'u2', message: '', createdAt: 'x' },
        { id: 'r2', fields: ['iban'], assigneeId: 'u3', requestedBy: 'me', message: '', createdAt: 'x', doneAt: 'y' },
        { id: 'bad' },
    ],
    fieldNotes: [{ id: 'n1', key: '', userId: 'u2', text: 'Mind the date', at: 'x' }, { id: 7 }],
    fillReview: {
        at: 'x',
        checked: 3,
        findings: [
            { key: 'note', kind: 'rewrite', reason: 'Shorter', suggestion: 'new', was: '"old"' },
            { key: 'client', kind: 'doubt', reason: 'Changed since', was: '"Other"' },
            { key: 'x', kind: 'weird', reason: 'no' },
        ],
    },
};
const BODY = {
    document: {
        name: 'Offer',
        projectId: 'p1',
        versionId: 'v9',
        docType: 'invoice',
        kind: 'document',
        contract: {
            parameters: [
                { key: 'client', label: 'Client', required: true, summary: 'Who pays', default: 'Walk-in' },
                { key: 'vat', type: 'number', required: true, instructions: 'The VAT number. It is on the letterhead. '.repeat(6) },
                { key: 'lines', type: 'list', fields: [{ key: 'amount', type: 'number' }, { nokey: true }] },
                { key: 'total', type: 'number', calculate: { op: 'sum', list: 'lines', field: 'amount' } },
                { key: 'kind', type: 'choice', options: ['a', 2, 'b'], example: { a: 1 } },
                { label: 'no key' },
            ],
        },
        settings: SETTINGS,
    },
};
const ANSWERS: unknown[] = [
    { values: { a: 1 }, missingRequired: [{ key: 'vat', label: 'VAT' }], issues: ['x'], rejected: [{ key: 'vat', message: 'No number' }], complete: false, filled: 2, total: 5, finished: false, versionId: 'v2', ...SETTINGS },
    { complete: true, finished: true, review: { at: 'x', findings: [{ key: 'a', kind: 'doubt', reason: 'r' }] } },
    null,
    'junk',
];

const PEOPLE_WEB = {
    ownerId: 'owner',
    members: [
        { sharedWithType: 'user', sharedWithId: 'u2', permission: 'editor' },
        { sharedWithType: 'user', sharedWithId: 'u3', permission: 'viewer' },
        { sharedWithType: 'group', sharedWithId: 'g1', permission: 'editor' },
        { sharedWithType: 'user', sharedWithId: 'me', permission: 'editor' },
    ],
    people: { owner: { name: 'Olga' }, u2: { name: 'Bram' }, me: { name: 'Me' } },
};
const PEOPLE: ProjectPeople = { ownerId: 'owner', editors: ['u2', 'me'], names: { owner: 'Olga', u2: 'Bram', me: 'Me' } };
const fillRefsCases: FillToolStep[][] = [
    [],
    [
        { name: 'template_fill_start', result: { documentId: 'd1' }, resultPreview: '{"documentId":"d1","x":1}' },
        { name: 'web_search', result: 'x', resultPreview: 'x' },
        { name: 'template_fill_set_values', result: '{"documentId":"d1","filled":2}', resultPreview: '{"documentId":"d1"' },
        { name: 'template_fill_finish', result: { documentId: 'd2' }, resultPreview: '{"documentId":"d2"}' },
        { name: 'template_fill_status', result: { error: 'gone' }, resultPreview: '{"error":"gone"}' },
    ],
    [
        { name: 'template_fill_start', resultPreview: '{"documentId":"d1","fields":[' },
        { name: 'template_fill_set_values', resultPreview: '{"documentId":"d1' },
        { name: 'template_fill_status', resultPreview: '{"documentId":""}' },
        { name: 'other', resultPreview: '{"documentId":"d9"}' },
    ],
];
const t = (key: string, fallback: string, params?: Record<string, unknown>) => `${key}|${fallback}|${JSON.stringify(params ?? {})}`;

describe('fill-in form lockstep', () => {
    it('reads the document and every answer as the web does', () => {
        const web = call(webApi.fillDocumentOf, BODY, 'd1') as Record<string, unknown>;
        const { url: _url, canFile: _canFile, ...shared } = web;
        expect(fillDocumentOf(BODY, 'd1')).toEqual(shared);
        expect(fillDocumentOf({}, 'd2')).toMatchObject({ id: 'd2', fields: [], values: {}, finished: false, projectId: null });
        for (const answer of ANSWERS) {
            expect(progressOf(answer)).toEqual(call(webApi.progressOf, answer));
            expect(teamOf(answer)).toEqual(call(webTeam.teamOf, answer));
        }
        expect(teamOf(SETTINGS, SETTINGS.sampleValues)).toEqual(call(webTeam.teamOf, SETTINGS, SETTINGS.sampleValues));
    });

    it('sends, counts and adds up the values the same way', () => {
        const doc = fillDocumentOf(BODY, 'd1');
        const samples: unknown[] = [undefined, null, '', '  ', 'x', 0, false, [], [{}], [{ a: ' ' }], [{ a: 'x' }, {}], ['', 'y'], { a: 1 }];
        for (const v of samples) expect(wireValue(v)).toEqual(call(webModel.wireValue, v));
        for (const values of [{}, SETTINGS.sampleValues, { client: ' ', vat: '1', lines: [{}] }]) {
            expect(localProgress(doc.fields, values)).toEqual(call(webModel.localProgress, doc.fields, values));
        }
        const total = doc.fields.find((f) => f.key === 'total') ?? {};
        for (const values of [{}, SETTINGS.sampleValues, { lines: [{ amount: '1.000' }, { amount: '0,1' }, { amount: '0.2' }] }, { lines: 'x' }]) {
            expect(calculatedValue(total, values)).toEqual(call(webModel.calculatedValue, total, values));
        }
    });

    it('names, hints and guides as the web does', () => {
        const team: FillTeam = fillDocumentOf(BODY, 'd1').team;
        expect(team.requests).toHaveLength(2);
        for (const me of ['me', 'u2', null]) {
            expect(colleaguesOf(PEOPLE, me)).toEqual(call(webPeople.colleaguesOf, PEOPLE_WEB, me));
            for (const id of ['me', 'u2', 'gone']) expect(nameFor(PEOPLE, me, id, t)).toEqual(call(webPeople.nameFor, PEOPLE_WEB, me, id, t));
            const name = (id: string) => `<${id}>`;
            expect(fieldHints({ requests: team.requests, filledBy: team.filledBy, meId: me }, name, t)).toEqual(
                call(webPeople.fieldHints, { requests: team.requests, filledBy: team.filledBy, meId: me }, name, t),
            );
            expect(askedOfMe(team.requests, me, { note: 'x' })).toEqual(call(webPeople.askedOfMe, team.requests, me, { note: 'x' }));
        }
        const inputs: GuideInput[] = [
            { editable: false, finished: false, missing: [], team, meId: 'me', values: {}, checkAhead: true },
            { editable: true, finished: true, missing: [], team, meId: 'me', values: {}, checkAhead: true },
            { editable: true, finished: false, missing: ['vat'], team, meId: 'me', values: {}, checkAhead: true },
            { editable: true, finished: false, missing: ['iban', 'x'], team, meId: 'u2', values: {}, checkAhead: true },
            { editable: true, finished: false, missing: [], team, meId: 'u3', values: {}, checkAhead: true },
            { editable: true, finished: false, missing: [], team: { ...team, review: null }, meId: 'u3', values: {}, checkAhead: true },
            { editable: true, finished: false, missing: [], team: { ...team, review: null }, meId: 'u3', values: {}, checkAhead: false },
        ];
        for (const input of inputs) expect(guideStep(input)).toEqual(call(webPeople.guideStep, input));
        expect(isOpenRequest(team.requests[1]!)).toBe(call(webTeam.isOpenRequest, team.requests[1]));
    });

    it('finds the documents an answer filled in, live and saved', () => {
        for (const steps of fillRefsCases) {
            const live = steps.filter((s) => s.result !== undefined).map((s) => ({ name: s.name, result: s.result }));
            const saved = steps.map((s) => ({ name: s.name, resultPreview: s.resultPreview }));
            expect(templateFillRefs(steps)).toEqual(call(webRefs.templateFillRefs, live, saved));
        }
    });
});
