import { docKindOf, sidePanelOf } from './documentPick';

describe('sidePanelOf', () => {
    it('names a notebook, a deck and a page for what they are', () => {
        expect(sidePanelOf({ id: 'n1', docType: 'notebook' })).toEqual({ id: 'n1', kind: 'notebook' });
        expect(sidePanelOf({ id: 'd1', docType: 'presentation', name: 'Pitch' })).toEqual({ id: 'd1', kind: 'deck', name: 'Pitch' });
        expect(sidePanelOf({ id: 'p1', docType: 'report' })).toEqual({ id: 'p1', kind: 'page' });
    });
});

describe('docKindOf', () => {
    it('reads the route param, leaving out a kind nobody defined', () => {
        expect(docKindOf('deck')).toBe('deck');
        expect(docKindOf('notebook')).toBe('notebook');
        expect(docKindOf('sheet')).toBeUndefined();
        expect(docKindOf(undefined)).toBeUndefined();
    });
});
