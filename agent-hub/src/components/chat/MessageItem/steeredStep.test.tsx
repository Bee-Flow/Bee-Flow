import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import ChatActivity from './ChatActivity';
import { describeChatTool } from './chatToolCallDisplay';

/**
 * A guard's refusal that steers the assistant the right way (the person's own file is changed, not rebuilt; the
 * document a source already has; the selection) and a PDF render that kept the delivered version are no failed steps
 * for the person: one calm line, no arguments, not counted as failed. Live (the result) and after a reload (the stored
 * row's `steered` verdict, or the cut-off preview of a kept PDF).
 */
const PDF_ARGS = { documentId: 'd1', format: 'pdf', fileName: 'Offerte.pdf' };

describe('a step that steered the assistant', () => {
    it('reads as one calm line, not a failure, live and stored', () => {
        const own = describeChatTool({ name: 'create_word_document', args: { title: 'Brief' }, status: 'done' }, { result: { error: 'This is the person\'s own file "Brief.docx": change it with office_edit.', steer: 'own_file' } });
        expect(own).toMatchObject({ status: 'steered', title: 'Your own file is changed, not rebuilt', detail: '', error: null });
        const stored = describeChatTool({ name: 'create_document', args: { docType: 'quote', useHouseStyle: false }, status: 'done', steered: 'existing_document', resultPreview: '{"error":"\\"Offerte-groepenkast.pdf\\" already has its document' });
        expect(stored).toMatchObject({ status: 'steered', title: 'Existing document used', detail: '', error: null });
        expect(describeChatTool({ name: 'office_edit', args: { file: 'Deck.pptx' }, status: 'done' }, { result: { error: 'The person selected s2/2.', stored: false, steer: 'selection' } }).title).toBe('Kept to your selection');
    });

    it('a PDF render that kept the delivered version says which version stays, live and from the stored preview', () => {
        const kept = { success: true, delivered: false, kept: { name: 'Offerte (nieuwe opmaak).pdf', version: 2 }, regression: ['pages 2 → 1'] };
        expect(describeChatTool({ name: 'document_download', args: PDF_ARGS, status: 'done' }, { result: kept }))
            .toMatchObject({ status: 'steered', title: 'Version 2 stays the delivered PDF', detail: '' });
        const preview = JSON.stringify(kept).slice(0, 90);
        expect(describeChatTool({ name: 'document_download', args: PDF_ARGS, status: 'done', resultPreview: preview }).title).toBe('Version 2 stays the delivered PDF');
        const limit = { success: true, delivered: false, renderLimit: { used: 3, max: 3 } };
        expect(describeChatTool({ name: 'document_download', args: PDF_ARGS, status: 'done' }, { result: limit }))
            .toMatchObject({ status: 'steered', title: 'Limit for this answer reached' });
        const keptUnnamed = { success: true, delivered: false, kept: { name: 'Offerte.pdf' } };
        expect(describeChatTool({ name: 'document_download', args: PDF_ARGS, status: 'done' }, { result: keptUnnamed }).title).toBe('The delivered PDF stays as it was');
        expect(describeChatTool({ name: 'document_download', args: PDF_ARGS, status: 'done' }, { result: { success: true, delivered: true } }).title).toBe('Made a PDF');
    });

    it('is not counted as failed and shows no arguments', async () => {
        render(<ChatActivity msg={{
            toolHistory: [
                { name: 'create_document', args: { docType: 'quote', useHouseStyle: false }, status: 'done', steered: 'existing_document' },
                { name: 'document_download', args: PDF_ARGS, status: 'done' },
            ],
            toolResults: [{ name: 'document_download', result: { success: true, delivered: true } }],
        }} />);
        expect(screen.queryByText(/failed/)).toBeNull();
        await userEvent.click(screen.getByTestId('chat-activity-fold'));
        expect(screen.getByText('Existing document used')).toBeTruthy();
        expect(screen.queryByText(/quote/i)).toBeNull();
        expect(screen.queryByText(/house style/i)).toBeNull();
        const row = screen.getByText('Existing document used').closest('[data-testid="chat-activity-row"]') as HTMLElement;
        expect(row.dataset.status).toBe('steered');
        expect(row.querySelector('details, summary')).toBeNull();
    });
});
