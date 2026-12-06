import { describe, expect, it } from 'vitest';
import { BASIC_CATALOG_ID } from '@shared/a2ui/index.mjs';
import { friendlyActionName, userActionOf } from './actions';
import { a2uiConversationOf, foldA2uiConversation, surfacesOwnedBy, updatesOf } from './conversation';
import { dateTimeMode, toInputValue } from './dateTime';
import { addEdit, effectiveModel, pathsOverlap } from './localModel';
import { openableUrl } from './links';

const create = (surfaceId: string) => ({ version: '1.0', createSurface: { surfaceId, catalogId: BASIC_CATALOG_ID, dataModel: { a: 1 } } });
const update = (surfaceId: string, path?: string) => ({ version: '1.0', updateDataModel: { surfaceId, ...(path === undefined ? {} : { path }), value: 2 } });

describe('the fold of a conversation', () => {
    const messages = [
        { id: 'u1', role: 'user', a2ui: [create('fake')] },
        { id: 'a1', role: 'assistant', a2ui: [create('s1'), update('s1', '/a')] },
        { id: 'a2', role: 'assistant', a2ui: [create('s2'), update('s1'), { nonsense: true }] },
        { id: 'a3', role: 'assistant', a2ui: [{ version: '1.0', deleteSurface: { surfaceId: 's2' } }] },
    ];

    it('knows which answer created each surface and which paths the AI updated', () => {
        const conv = foldA2uiConversation(messages);
        expect(conv.owners).toEqual({ s1: 'a1', s2: 'a2' });
        expect(updatesOf(conv, 's1')).toEqual(['/a', '']);
        expect(surfacesOwnedBy(conv, 'a1').map(s => s.surfaceId)).toEqual(['s1']);
        expect(surfacesOwnedBy(conv, 'a2')).toEqual([]);
        expect(surfacesOwnedBy(conv, 'u1')).toEqual([]);
    });

    it('folds once while the answers\' lists stay the same', () => {
        expect(a2uiConversationOf(messages)).toBe(a2uiConversationOf([...messages]));
        expect(a2uiConversationOf(messages)).not.toBe(a2uiConversationOf([...messages, { id: 'a4', role: 'assistant', a2ui: [update('s1')] }]));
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
