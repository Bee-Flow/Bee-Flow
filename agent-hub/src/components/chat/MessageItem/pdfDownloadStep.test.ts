import { describe, it, expect } from 'vitest';
import { describeChatTool } from './chatToolCallDisplay';

/** A document_download that makes a PDF reads "Made a PDF" (and "Making a PDF" while it runs). */
describe('the row of a PDF download', () => {
    it('names the PDF, done and running; a spreadsheet download keeps its own row', () => {
        const pdf = { name: 'document_download', args: { documentId: 'd1', format: 'pdf', fileName: 'Offerte.pdf' } };
        expect(describeChatTool({ ...pdf, status: 'done' }).title).toBe('Made a PDF');
        expect(describeChatTool({ ...pdf, status: 'done' }).detail).toBe('Offerte.pdf');
        expect(describeChatTool({ ...pdf, status: 'running' }, { streaming: true }).title).toBe('Making a PDF');
        expect(describeChatTool({ name: 'document_download', args: { documentId: 'd1', format: 'xlsx' }, status: 'done' }).title).toBe('Prepared the document for download');
    });
});
