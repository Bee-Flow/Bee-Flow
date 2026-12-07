import { describe, expect, it } from 'vitest';
import { BASIC_CATALOG_ID } from '@shared/a2ui/index.mjs';
import { friendlyActionName, userActionOf } from './actions';
import { a2uiConversationOf, foldA2uiConversation, MAX_VERSIONS, pictureUrlsTouchedBy, placesOf, surfacesOwnedBy, updatesOf, versionsOf } from './conversation';
import { dateTimeMode, toInputValue } from './dateTime';
import { addEdit, effectiveModel, pathsOverlap } from './localModel';
import { openableUrl } from './links';
import { surfaceTitleOf } from './surfaceTitle';

const create = (surfaceId: string) => ({ version: '1.0', createSurface: { surfaceId, catalogId: BASIC_CATALOG_ID, dataModel: { a: 1 } } });
const update = (surfaceId: string, path?: string) => ({ version: '1.0', updateDataModel: { surfaceId, ...(path === undefined ? {} : { path }), value: 2 } });

describe('the fold of a conversation', () => {
    const messages = [
        { id: 'u1', role: 'user', a2ui: [create('fake')] },
        { id: 'a1', role: 'assistant', a2ui: [create('s1'), update('s1', '/a')] },
        { id: 'a2', role: 'assistant', a2ui: [create('s2'), update('s1'), { nonsense: true }] },
        { id: 'a3', role: 'assistant', a2ui: [{ version: '1.0', deleteSurface: { surfaceId: 's2' } }] },
    ];

    it('knows which answer created each surface, which shows it live, and which paths the AI updated', () => {
        const conv = foldA2uiConversation(messages);
        expect(conv.creators).toEqual({ s1: 'a1', s2: 'a2' });
        // s1 moved to a2, the latest answer that changed it; s2 was deleted in a3 and shows live nowhere.
        expect(conv.owners).toEqual({ s1: 'a2' });
        expect(updatesOf(conv, 's1')).toEqual(['/a', '']);
        expect(surfacesOwnedBy(conv, 'a1')).toEqual([]);
        expect(surfacesOwnedBy(conv, 'a2').map(s => s.surfaceId)).toEqual(['s1']);
        expect(surfacesOwnedBy(conv, 'u1')).toEqual([]);
    });

    it('keeps a version of every surface after each answer that touched it', () => {
        const conv = foldA2uiConversation(messages);
        const s1 = versionsOf(conv, 's1');
        expect(s1.map(v => v.msgId)).toEqual(['a1', 'a2']);
        // The core keeps the root model an object: a whole-model update with a number empties it.
        expect(s1.map(v => v.surface.dataModel)).toEqual([{ a: 2 }, {}]);
        expect(s1.map(v => v.updates)).toEqual([['/a'], ['/a', '']]);
        // A deleted surface keeps its history.
        expect(versionsOf(conv, 's2').map(v => v.msgId)).toEqual(['a2']);
    });

    it('places a surface live under its latest answer and as a stub under the earlier ones', () => {
        const conv = foldA2uiConversation(messages);
        expect(placesOf(conv, 'a1')).toEqual([{ surfaceId: 's1', live: false, exists: true, version: versionsOf(conv, 's1')[0] }]);
        expect(placesOf(conv, 'a2').map(p => [p.surfaceId, p.live, p.exists])).toEqual([['s2', false, false], ['s1', true, true]]);
        // The deleting answer draws nothing for it.
        expect(placesOf(conv, 'a3')).toEqual([]);
        expect(placesOf(conv, 'u1')).toEqual([]);
    });

    it('a surface made and removed in one answer leaves no place', () => {
        const conv = foldA2uiConversation([{ id: 'a1', role: 'assistant', a2ui: [create('s'), { version: '1.0', deleteSurface: { surfaceId: 's' } }] }]);
        expect(placesOf(conv, 'a1')).toEqual([]);
    });

    it('moves along with a streaming answer as soon as it touches the surface', () => {
        const first = { id: 'a1', role: 'assistant', a2ui: [create('s')] };
        const streaming = { id: 'a2', role: 'assistant', isStreaming: true, a2ui: [] as unknown[] };
        expect(foldA2uiConversation([first, streaming]).owners).toEqual({ s: 'a1' });
        expect(foldA2uiConversation([first, { ...streaming, a2ui: [update('s', '/a')] }]).owners).toEqual({ s: 'a2' });
    });

    it('keeps at most MAX_VERSIONS versions: the first and the newest', () => {
        const answers: { id: string; role: string; a2ui: unknown[] }[] = [{ id: 'a0', role: 'assistant', a2ui: [create('s')] }];
        for (let i = 1; i < MAX_VERSIONS + 5; i++) answers.push({ id: `a${i}`, role: 'assistant', a2ui: [update('s', `/n${i}`)] });
        const conv = foldA2uiConversation(answers);
        const ids = versionsOf(conv, 's').map(v => v.msgId);
        expect(ids).toHaveLength(MAX_VERSIONS);
        expect(ids[0]).toBe('a0');
        expect(ids.at(-1)).toBe(`a${MAX_VERSIONS + 4}`);
        expect(ids[1]).toBe('a6');
        // An answer whose version was dropped still shows a stub, without a version to open.
        expect(placesOf(conv, 'a1')).toEqual([{ surfaceId: 's', live: false, exists: true, version: null }]);
    });

    it('a message about an unknown surface touches nothing', () => {
        const conv = foldA2uiConversation([{ id: 'a1', role: 'assistant', a2ui: [update('ghost')] }]);
        expect(conv.touched).toEqual({});
    });

    it('folds once while the answers\' lists stay the same', () => {
        expect(a2uiConversationOf(messages)).toBe(a2uiConversationOf([...messages]));
        expect(a2uiConversationOf(messages)).not.toBe(a2uiConversationOf([...messages, { id: 'a4', role: 'assistant', a2ui: [update('s1')] }]));
    });
});

describe('what a stub and the image preview read from a version', () => {
    const surface = (components: unknown[], dataModel: Record<string, unknown> = {}) => foldA2uiConversation([{
        id: 'a1', role: 'assistant', a2ui: [{ version: '1.0', createSurface: { surfaceId: 's', catalogId: BASIC_CATALOG_ID, components, dataModel } }],
    }]);

    it('titles a surface by its first heading, else a titled component, else nothing', () => {
        const title = (components: unknown[], model?: Record<string, unknown>) => surfaceTitleOf(versionsOf(surface(components, model), 's')[0].surface);
        expect(title([
            { id: 'root', component: 'Column', children: ['body', 'head'] },
            { id: 'body', component: 'Text', text: 'Plain text' },
            { id: 'head', component: 'Text', text: '## **Sales** per quarter' },
        ])).toBe('Sales per quarter');
        expect(title([{ id: 'root', component: 'Text', variant: 'h2', text: { '@path': '/t' } }], { t: 'Trip to Rome' })).toBe('Trip to Rome');
        expect(title([{ id: 'root', component: 'Callout', title: 'Heads up', text: 'x' }])).toBe('Heads up');
        expect(title([{ id: 'root', component: 'Text', text: 'just words' }])).toBeNull();
    });

    it('lists the pictures of the surfaces an answer touched', () => {
        const literal = surface([{ id: 'root', component: 'Image', url: 'https://host/api/images/a.png' }]);
        expect(pictureUrlsTouchedBy(literal, 'a1')).toEqual(['https://host/api/images/a.png']);
        const bound = surface([{ id: 'root', component: 'Image', url: { '@path': '/hero' } }], { hero: '/api/images/b.png', n: 3 });
        expect(pictureUrlsTouchedBy(bound, 'a1')).toEqual(['/api/images/b.png']);
        expect(pictureUrlsTouchedBy(surface([{ id: 'root', component: 'Text', text: '/api/images/c.png' }]), 'a1')).toEqual([]);
        expect(pictureUrlsTouchedBy(literal, 'a2')).toEqual([]);
    });
});

describe('the local model', () => {
    it('lays the person\'s edits over the AI\'s model until the AI updates that path', () => {
        const edits = addEdit(addEdit([], { path: '/name', value: 'Ann', seen: 0 }), { path: '/city', value: 'Delft', seen: 0 });
        expect(effectiveModel({ name: 'x' }, edits, [])).toEqual({ name: 'Ann', city: 'Delft' });
        expect(effectiveModel({ name: 'Bob' }, edits, ['/name'])).toEqual({ name: 'Bob', city: 'Delft' });
        expect(effectiveModel({ name: 'Bob' }, edits, [''])).toEqual({ name: 'Bob' });
        expect(addEdit(edits, { path: '/name', value: 'Annie', seen: 1 }).map(e => e.value)).toEqual(['Delft', 'Annie']);
    });

    it('paths overlap when one lies inside the other', () => {
        expect(pathsOverlap('/a', '/a/b')).toBe(true);
        expect(pathsOverlap('/a/b', '/a')).toBe(true);
        expect(pathsOverlap('/ab', '/a')).toBe(false);
        expect(pathsOverlap('/', '/x')).toBe(true);
    });
});

describe('small helpers', () => {
    it('names an action readably and reads it from a person\'s message', () => {
        expect(friendlyActionName('submitContactForm')).toBe('Submit contact form');
        expect(friendlyActionName('book_table-now')).toBe('Book table now');
        expect(userActionOf({ role: 'user', a2uiAction: { name: 'go', userMessage: ' Went ' } })).toEqual({ name: 'go', userMessage: 'Went' });
        expect(userActionOf({ role: 'assistant', a2uiAction: { name: 'go' } })).toBeNull();
        expect(userActionOf({ role: 'user', a2uiAction: 'go' })).toBeNull();
    });

    it('opens only http, https and mailto', () => {
        expect(openableUrl('https://example.com/a')).toBe('https://example.com/a');
        expect(openableUrl('mailto:a@example.com')).toBe('mailto:a@example.com');
        expect(openableUrl('javascript:alert(1)')).toBeNull();
        expect(openableUrl('data:text/html,x')).toBeNull();
        expect(openableUrl(42)).toBeNull();
    });

    it('moves ISO values in and out of the date and time pickers', () => {
        expect(dateTimeMode(true, false)).toBe('date');
        expect(dateTimeMode(false, true)).toBe('time');
        expect(dateTimeMode(true, true)).toBe('datetime-local');
        expect(toInputValue('2026-12-06T14:30:00Z', 'date')).toBe('2026-12-06');
        expect(toInputValue('2026-12-06T14:30:00Z', 'time')).toBe('14:30');
        expect(toInputValue('14:30', 'time')).toBe('14:30');
        expect(toInputValue('2026-12-06', 'datetime-local')).toBe('2026-12-06T00:00');
        expect(toInputValue('', 'datetime-local')).toBe('');
    });
});
