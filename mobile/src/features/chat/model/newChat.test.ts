import { newChatHref, stageNewChatFiles, takeNewChatFiles } from './newChat';

describe('newChatHref', () => {
    it('sends only the draft when nothing else was set', () => {
        expect(newChatHref('Hi & bye', [], true)).toBe('/chat/new?draft=Hi%20%26%20bye');
    });

    it('carries the attached bases and a paused memory', () => {
        expect(newChatHref('Q', ['kb1', 'kb2'], false)).toBe('/chat/new?draft=Q&kb=kb1%2Ckb2&memory=off');
    });

    it('leaves the draft out of a files-only send', () => {
        expect(newChatHref('', [], true)).toBe('/chat/new');
        expect(newChatHref('', ['kb1'], true)).toBe('/chat/new?kb=kb1');
    });
});

describe('newChatHref, what else the composer held', () => {
    it('carries incognito and the Image switch', () => {
        expect(newChatHref('Q', [], true, { incognito: true, createImage: true })).toBe('/chat/new?draft=Q&incognito=1&image=1');
    });

    it('carries the document and the project of an ordinary chat', () => {
        expect(newChatHref('Q', [], true, { document: { id: 'd 1', kind: 'deck' }, projectId: 'p1' })).toBe(
            '/chat/new?draft=Q&doc=d%201&docKind=deck&project=p1',
        );
        expect(newChatHref('', [], true, { document: { id: 'd1' } })).toBe('/chat/new?doc=d1');
    });

    it('leaves the document and the project out of an incognito chat', () => {
        expect(newChatHref('Q', [], true, { incognito: true, document: { id: 'd1' }, projectId: 'p1' })).toBe('/chat/new?draft=Q&incognito=1');
    });
});

describe('the files handed to a new chat', () => {
    const photo = { name: 'photo.jpg', mimeType: 'image/jpeg', uri: 'file:///cache/photo.jpg' };

    it('are taken once: the next new chat gets none', () => {
        stageNewChatFiles([photo]);
        expect(takeNewChatFiles()).toEqual([photo]);
        expect(takeNewChatFiles()).toEqual([]);
    });

    it('are the last send’s only', () => {
        stageNewChatFiles([photo]);
        stageNewChatFiles([]);
        expect(takeNewChatFiles()).toEqual([]);
    });
});
