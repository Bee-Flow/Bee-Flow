import { describe, expect, it, vi } from 'vitest';
import type { PartSave, PartSaveResult } from './collabApi';
import { PartSession, definitionCodec, modelCodec, sameContent } from './partSession';
import type { PartChannel, RemoteDoc } from './partSession';
import type { AppDefinition } from '../inspector/appDefinition';

const screen = (id: string, title: string) => ({ id, name: id, title, sections: [] });
const doc = (screens: Array<ReturnType<typeof screen>>, actions: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
    ({ meta: { name: 'Shop' }, ...extra, screens, actions }) as unknown as AppDefinition;

const okSave = (saves: PartSave[], version: number, rev = 2): PartSaveResult => ({
    ok: true, version, saved: saves.map((s) => ({ part: s.part, revision: rev, content: s.content })), also: [], held: [], warnings: [], repairs: [],
});

function channel(answers: Array<(saves: PartSave[]) => PartSaveResult>, remote?: RemoteDoc<unknown>): PartChannel & { sent: PartSave[][] } {
    const sent: PartSave[][] = [];
    return {
        sent,
        save: vi.fn(async (saves: PartSave[]) => { sent.push(saves); const next = answers.shift(); if (!next) throw new Error('no answer'); return next(saves); }),
        read: vi.fn(async () => { if (!remote) throw new Error('no remote'); return remote; }),
    };
}

const revs = (parts: string[], revision = 1) => Object.fromEntries(parts.map((p) => [p, { revision, by: null, at: null }]));

function seeded(start: AppDefinition, ch: PartChannel, version = 1): PartSession<AppDefinition> {
    const s = new PartSession(definitionCodec, ch);
    s.reseed(start, { doc: start, parts: revs([...definitionCodec.split(start).keys()]), version });
    return s;
}

describe('PartSession for an app definition', () => {
    it('sends only the screen that changed, with the revision it was loaded at', async () => {
        const start = doc([screen('a', 'A'), screen('b', 'B')]);
        const ch = channel([(s) => okSave(s, 2)]);
        const session = seeded(start, ch);
        const edited = doc([screen('a', 'A2'), screen('b', 'B')]);
        const out = await session.save(edited, () => edited);
        expect(ch.sent[0]).toEqual([{ part: 'screen:a', baseRevision: 1, content: screen('a', 'A2') }]);
        expect(out.ok).toBe(true);
        expect(session.changes(edited)).toEqual([]);
    });

    it('answers a real conflict per screen and still saves the other screen', async () => {
        const start = doc([screen('a', 'A'), screen('b', 'B')]);
        const theirs = screen('a', 'theirs');
        const ch = channel([
            () => ({ ok: false, conflicts: [{ part: 'screen:a', revision: 3, by: 'u2', content: theirs }], version: 4, error: 'x' }),
            (s) => okSave(s, 5),
        ]);
        const session = seeded(start, ch);
        const edited = doc([screen('a', 'mine'), screen('b', 'B2')]);
        const out = await session.save(edited, () => edited);
        expect(ch.sent[1].map((s) => s.part)).toEqual(['screen:b']);
        expect(out.ok).toBe(false);
        if (out.ok || !('partConflicts' in out)) throw new Error('expected a conflict');
        expect(out.partConflicts).toEqual([expect.objectContaining({ part: 'screen:a', by: 'u2', content: theirs, mine: screen('a', 'mine') })]);

        // Keep mine: the next save goes on top of their revision.
        expect(session.resolve(out.partConflicts[0], 'mine')).toBeNull();
        expect(session.changes(edited)).toEqual([{ part: 'screen:a', baseRevision: 3, content: screen('a', 'mine') }]);
        // Take theirs: nothing left to send once the editor shows theirs.
        expect(session.resolve(out.partConflicts[0], 'theirs')).toEqual({ part: 'screen:a', content: theirs });
        expect(session.changes(definitionCodec.apply(edited, [{ part: 'screen:a', content: theirs }]))).toEqual([]);
    });

    it('heals a stale revision whose content is what this tab had, and merges two new screens in the order', async () => {
        const start = doc([screen('a', 'A')]);
        const ch = channel([
            () => ({
                ok: false, version: 3, error: 'x', conflicts: [
                    { part: 'screen:a', revision: 2, by: null, content: screen('a', 'A') },
                    { part: 'order', revision: 2, by: 'u2', content: ['a', 'c'] },
                ],
            }),
            (s) => okSave(s, 4, 3),
        ]);
        const session = seeded(start, ch);
        const edited = doc([screen('a', 'A2'), screen('b', 'B')]);
        const out = await session.save(edited, () => edited);
        expect(out.ok).toBe(true);
        const second = Object.fromEntries(ch.sent[1].map((s) => [s.part, s]));
        expect(second['screen:a'].baseRevision).toBe(2);
        expect(second.order).toEqual({ part: 'order', baseRevision: 2, content: ['a', 'c', 'b'] });
        if (!out.ok) throw new Error('expected ok');
        // The merged order comes back into the editor; c arrives with the next read.
        expect(out.adopt?.screens?.map((s) => (s as { id: string }).id)).toEqual(['a', 'b']);
        expect(out.stale).toBe(true);
    });

    it('adopts what the server rewrote only where the editor did not change it since the save', async () => {
        const start = doc([screen('a', 'A')], { go: { steps: [] } });
        const withSid = { steps: [{ type: 'notify', sid: 's1' }] };
        const ch = channel([(s) => ({ ...okSave(s, 2), saved: [{ part: 'action:go', revision: 2, content: withSid }], also: [{ part: 'app', revision: 2, content: { meta: { name: 'Shop' }, schemaVersion: 4 } }] })]);
        const session = seeded(start, ch);
        const edited = doc([screen('a', 'A')], { go: { steps: [{ type: 'notify' }] } });
        const typedOn = doc([screen('a', 'later')], { go: { steps: [{ type: 'notify' }] } });
        const out = await session.save(edited, () => typedOn);
        if (!out.ok) throw new Error('expected ok');
        expect(out.adopt?.actions).toEqual({ go: withSid });
        expect((out.adopt as unknown as { schemaVersion: number }).schemaVersion).toBe(4);
        expect(out.adopt?.screens).toEqual([screen('a', 'later')]);
        expect(session.changes(out.adopt as AppDefinition).map((c) => c.part)).toEqual(['screen:a']);
    });

    it('does not send a held part again, and a sync takes the parts edited elsewhere', async () => {
        const start = doc([screen('a', 'A'), screen('b', 'B')]);
        const ch = channel([(s) => ({ ...okSave([], 1), held: [{ changeId: 'c1', part: s[0].part, reasons: ['code'] }] })]);
        const session = seeded(start, ch);
        const edited = doc([screen('a', 'A'), screen('b', 'held')]);
        const out = await session.save(edited, () => edited);
        if (!out.ok) throw new Error('expected ok');
        expect(out.held).toEqual([{ changeId: 'c1', part: 'screen:b', reasons: ['code'] }]);
        expect(session.changes(edited)).toEqual([]);

        const mine = doc([screen('a', 'mine'), screen('b', 'held')]);
        const remote = doc([screen('a', 'theirs'), screen('b', 'B'), screen('c', 'C')]);
        const merged = session.sync(mine, { doc: remote, parts: revs(['app', 'order', 'screen:a', 'screen:b', 'screen:c'], 5), version: 9 });
        // Screen a is edited here and keeps its content (and its old revision), c arrives, and b shows
        // what is stored: the held change waits in the list of pending changes, not in the draft.
        expect(merged.screens).toEqual([screen('a', 'mine'), screen('b', 'B'), screen('c', 'C')]);
        expect(session.changes(merged)).toEqual([{ part: 'screen:a', baseRevision: 1, content: screen('a', 'mine') }]);
        expect(session.version).toBe(9);
    });

    it('passes an invalid or managed answer through unchanged', async () => {
        const start = doc([screen('a', 'A')]);
        const refused: PartSaveResult = { ok: false, invalid: true, errors: ['bad'], warnings: [], error: 'The app is not valid.' };
        const session = seeded(start, channel([() => refused]));
        const edited = doc([screen('a', 'A2')]);
        expect(await session.save(edited, () => edited)).toBe(refused);
    });

    it('merges a screen both changed when the changes touch different components, and sends the merge', async () => {
        const node = (id: string, label: string) => ({ id, type: 'Text', props: { label } });
        const withNodes = (...children: object[]) => ({ id: 'a', name: 'a', title: 'A', sections: [{ id: 's1', children }] }) as unknown as ReturnType<typeof screen>;
        const start = doc([withNodes(node('n1', 'one'), node('n2', 'two'))]);
        const theirs = withNodes(node('n1', 'ONE'), node('n2', 'two'));
        const ch = channel([
            () => ({ ok: false, conflicts: [{ part: 'screen:a', revision: 3, by: 'u2', content: theirs }], version: 4, error: 'x' }),
            (s) => okSave(s, 5, 4),
        ]);
        const session = seeded(start, ch);
        const edited = doc([withNodes(node('n1', 'one'), node('n2', 'TWO'))]);
        const out = await session.save(edited, () => edited);
        expect(out.ok).toBe(true);
        expect(ch.sent[1]).toEqual([{ part: 'screen:a', baseRevision: 3, content: withNodes(node('n1', 'ONE'), node('n2', 'TWO')) }]);
    });

    it('names the parts this tab saved that someone saved again since, once', async () => {
        const start = doc([screen('a', 'A'), screen('b', 'B')]);
        const ch = channel([(s) => okSave(s, 2, 2)]);
        const session = seeded(start, ch);
        const edited = doc([screen('a', 'A2'), screen('b', 'B')]);
        await session.save(edited, () => edited);
        const remote = { doc: doc([screen('a', 'theirs'), screen('b', 'B')]), parts: { ...revs(['app', 'order', 'screen:b']), 'screen:a': { revision: 3, by: 'u2', at: null } }, version: 3 };
        expect(session.replacedIn(remote)).toEqual([{ part: 'screen:a', by: 'u2' }]);
        expect(session.replacedIn(remote)).toEqual([]);
    });

    it('does not say a part was replaced while this tab has edits of it that it keeps', async () => {
        const start = doc([screen('a', 'A')]);
        const ch = channel([(s) => okSave(s, 2, 2)]);
        const session = seeded(start, ch);
        const edited = doc([screen('a', 'A2')]);
        await session.save(edited, () => edited);
        const remote = { doc: doc([screen('a', 'theirs')]), parts: { ...revs(['app', 'order']), 'screen:a': { revision: 3, by: 'u2', at: null } }, version: 3 };
        expect(session.replacedIn(remote, doc([screen('a', 'A3')]))).toEqual([]);
    });
});

describe('the data model as objects', () => {
    const model = { tables: [{ id: 't1', name: 'Orders', fields: [], recipe: { steps: [1] } }], measures: [{ id: 'm1', expr: 'sum' }], roles: ['admin'] };

    it('splits tables, their recipes, measures and access into parts of their own', () => {
        expect([...modelCodec.split(model).keys()]).toEqual(['model:access', 'model:recipe:t1', 'model:table:t1', 'model:measure:m1']);
        expect(modelCodec.split(model).get('model:table:t1')).toEqual({ id: 't1', name: 'Orders', fields: [] });
    });

    it('applies a table edit without dropping its recipe, and a recipe edit on its own', () => {
        const renamed = modelCodec.apply(model, [{ part: 'model:table:t1', content: { id: 't1', name: 'Sales', fields: [] } }]);
        expect(renamed.tables).toEqual([{ id: 't1', name: 'Sales', fields: [], recipe: { steps: [1] } }]);
        const recipe = modelCodec.apply(model, [{ part: 'model:recipe:t1', content: { steps: [2] } }, { part: 'model:measure:m1', content: null }]);
        expect(sameContent(recipe, { ...model, tables: [{ ...model.tables[0], recipe: { steps: [2] } }], measures: [] })).toBe(true);
    });
});
