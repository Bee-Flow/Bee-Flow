import { askBeeRoute, chatDocKindOf, chatRoute } from './askBee';

describe('askBeeRoute', () => {
    it('opens a new chat with the document beside it, naming the kind only for a notebook (the server keeps no other)', () => {
        expect(askBeeRoute({ id: 'p 1', docType: 'page' })).toBe('/chat/new?doc=p%201');
        expect(askBeeRoute({ id: 'd1', docType: 'presentation' })).toBe('/chat/new?doc=d1');
        expect(askBeeRoute({ id: 'n1', docType: 'notebook' })).toBe('/chat/new?doc=n1&docKind=notebook');
        expect(askBeeRoute({ id: 'i1', docType: 'invoice' })).toBe('/chat/new?doc=i1');
    });

    it('knows no kind for anything else', () => {
        expect(['spreadsheet', 'file', 'quote', 'toString', 'page', 'presentation'].map(chatDocKindOf)).toEqual([null, null, null, null, null, null]);
        expect(chatRoute('c/1')).toBe('/chat/c%2F1');
    });
});
