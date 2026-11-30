import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

const { api } = vi.hoisted(() => ({ api: { getDocumentView: vi.fn() } }));
vi.mock('./documentsApi', () => api);

const { default: DocumentAskHome } = await import('./DocumentAskHome');

describe('DocumentAskHome', () => {
    it('names the document, keeps the composer and sends a starter as the first message', async () => {
        api.getDocumentView.mockResolvedValue({ document: { id: 'd1', name: 'Offer Q3' }, people: {} });
        const onAsk = vi.fn();
        render(
            <QueryClientProvider client={new QueryClient()}>
                <DocumentAskHome documentId="d1" onAsk={onAsk}><textarea aria-label="Message" /></DocumentAskHome>
            </QueryClientProvider>,
        );
        expect(await screen.findByText('Asking about: Offer Q3')).toBeInTheDocument();
        expect(screen.getByRole('heading', { name: 'Ask about this document' })).toBeInTheDocument();
        expect(screen.getByRole('textbox', { name: 'Message' })).toBeInTheDocument();
        await userEvent.setup().click(screen.getByRole('button', { name: 'Summarise this document' }));
        expect(onAsk).toHaveBeenCalledWith('Summarise this document');
    });
});
