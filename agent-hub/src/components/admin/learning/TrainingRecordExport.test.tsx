import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { jsonResponse, stubRecordingFetch } from '@/test/recordingFetch';
import TrainingRecordExport from './TrainingRecordExport';

const created: Blob[] = [];
beforeEach(() => {
    created.length = 0;
    URL.createObjectURL = vi.fn((b: Blob) => { created.push(b); return 'blob:record'; });
    URL.revokeObjectURL = vi.fn();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const csv = () => new Response('Name,Course\r\n', { status: 200, headers: { 'content-type': 'text/csv', 'content-disposition': 'attachment; filename="training-record-2026-12-10.csv"' } });

describe('TrainingRecordExport', () => {
    it('says what the record is and what it is not', () => {
        render(<TrainingRecordExport source="learning" />);
        expect(screen.getByText('Training record (AI literacy, EU AI Act art. 4)')).toBeTruthy();
        expect(screen.getByTestId('training-record-note').textContent).toMatch(/does not by itself show/);
    });

    it('downloads the CSV of the Learning Center route for the chosen period', async () => {
        const calls = stubRecordingFetch(() => csv());
        const user = userEvent.setup();
        render(<TrainingRecordExport source="learning" />);
        await user.type(screen.getByTestId('training-record-from'), '2026-01-01');
        await user.click(screen.getByTestId('training-record-csv'));
        await waitFor(() => expect(created.length).toBe(1));
        const url = new URL(calls[0].url, 'http://x');
        expect(url.pathname).toMatch(/\/ai\/learning\/training-record$/);
        expect(url.searchParams.get('format')).toBe('csv');
        expect(url.searchParams.get('from')).toBe('2026-01-01');
        expect(url.searchParams.has('to')).toBe(false);
    });

    it('the Compliance Center asks its own route for the PDF', async () => {
        const calls = stubRecordingFetch(() => new Response('%PDF-1.7', { status: 200, headers: { 'content-type': 'application/pdf' } }));
        const user = userEvent.setup();
        render(<TrainingRecordExport source="compliance" />);
        await user.click(screen.getByTestId('training-record-pdf'));
        await waitFor(() => expect(created.length).toBe(1));
        const url = new URL(calls[0].url, 'http://x');
        expect(url.pathname).toMatch(/\/api\/compliance\/iso\/training\/record$/);
        expect(url.searchParams.get('format')).toBe('pdf');
    });

    it('a refusal shows a message and saves no file', async () => {
        stubRecordingFetch(() => jsonResponse({ error: 'Organization admin access required' }, 403));
        const user = userEvent.setup();
        render(<TrainingRecordExport source="learning" />);
        await user.click(screen.getByTestId('training-record-csv'));
        expect((await screen.findByRole('alert')).textContent).toBe('Could not create the training record.');
        expect(created).toEqual([]);
    });
});
