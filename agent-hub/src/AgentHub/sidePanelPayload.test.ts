// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildSidePanelPayload } from './sidePanelPayload';
import { clearSheetPlace, publishSheetPlace } from '../pages/documents/spreadsheet/sheetPlace';

const base = { notebooksEnabled: true, showNotebook: false };

describe('buildSidePanelPayload', () => {
    it('sends sidePanelDocument only while a document is open', () => {
        expect(buildSidePanelPayload(base)).not.toHaveProperty('sidePanelDocument');
        expect(buildSidePanelPayload({ ...base, sidePanelDocumentId: null })).not.toHaveProperty('sidePanelDocument');
        expect(buildSidePanelPayload({ ...base, sidePanelDocumentId: 'd1' }).sidePanelDocument).toEqual({ id: 'd1' });
    });

    it('a spreadsheet beside the chat sends its tab and selection along', () => {
        publishSheetPlace('d1', { tab: 't2', selection: 'B2:B40', selectionKind: 'range' });
        expect(buildSidePanelPayload({ ...base, sidePanelDocumentId: 'd1' }).sidePanelDocument)
            .toEqual({ id: 'd1', tab: 't2', selection: 'B2:B40', selectionKind: 'range' });
        clearSheetPlace('d1');
        expect(buildSidePanelPayload({ ...base, sidePanelDocumentId: 'd1' }).sidePanelDocument).toEqual({ id: 'd1' });
    });

    it('an open notebook goes as its own id with kind notebook', () => {
        expect(buildSidePanelPayload({ ...base, sidePanelDocumentId: 'notebook/nb1' }).sidePanelDocument).toEqual({ id: 'nb1', kind: 'notebook' });
    });

    it('keeps the notebook and webpage parts', () => {
        const p = buildSidePanelPayload({
            ...base, showNotebook: true, notebookContent: 'hi',
            sidePanelWebpageId: 'w1', sidePanelWebpage: { name: 'Home' },
        });
        expect(p).toMatchObject({
            notebookspaceAvailable: true, notebookspaceContent: 'hi', notebookspaceSelection: '',
            sidePanelWebpage: { id: 'w1', name: 'Home' },
        });
    });
});
