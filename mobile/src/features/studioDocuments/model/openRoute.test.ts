import { documentRoute, opensInEditor } from './openRoute';

describe('documentRoute', () => {
    it('opens a notebook in the notebook screen, never the page editor', () => {
        expect(documentRoute({ id: 'n 1', docType: 'notebook' })).toBe('/notebooks/n%201');
    });

    it('opens a spreadsheet and a library file in their own read-only view', () => {
        expect(documentRoute({ id: 's1', docType: 'spreadsheet' })).toBe('/documents/sheet/s1');
        expect(documentRoute({ id: 'f1', docType: 'file' })).toBe('/documents/file/f1');
    });

    it('opens pages, presentations and laid-out documents in the editor', () => {
        for (const docType of ['page', 'presentation', 'invoice', 'document', 'letter']) {
            expect(documentRoute({ id: 'd1', docType })).toBe('/documents/d1');
            expect(opensInEditor(docType)).toBe(true);
        }
        expect(['notebook', 'spreadsheet', 'file'].map(opensInEditor)).toEqual([false, false, false]);
    });
});
