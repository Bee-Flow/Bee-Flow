import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FillDocument, FillProgress, TemplateFillApi } from '@/api/templateFillApi';
import { NO_TEAM } from '@/api/templateFillTeamApi';

/**
 * "Let Bee fill in from a source" on the fill-in form in the editor: the
 * person picks a meeting, Bee's proposals wait at their fields marked
 * "Proposed", and only a confirmed one is saved.
 */

import TemplateFillForm from '@/components/chat/MessageItem/TemplateFillForm';

const propose = vi.fn();
const MEETINGS = [{ id: 'm1', title: 'Overleg De Vries', status: 'done' }, { id: 'm2', title: 'Still running', status: 'processing' }];
const DOCUMENTS = [{ id: 'd1', name: 'This one' }, { id: 'd2', name: 'Notes De Vries' }];
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

const DOC: FillDocument = {
    id: 'd1', name: 'Offerte De Vries BV', url: '/app/studio/documents/d1', format: 'pdf', editable: true, finished: false, projectId: null,
    fields: [
        { key: 'client', type: 'text', label: 'Klantnaam', required: true },
        { key: 'date', type: 'date', label: 'Documentdatum', required: true },
        { key: 'summary', type: 'text', label: 'Samenvatting', required: true },
    ],
    values: {},
};
const progress = (over: Partial<FillProgress> = {}): FillProgress => ({ values: {}, missingRequired: [], issues: [], rejected: [], complete: false, filled: 0, total: 3, finished: false, team: NO_TEAM, ...over });

function show(ui: ReactNode) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
    propose.mockReset();
    // The server as the form reaches it: the meetings and documents to pick from, and Bee's proposals.
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url.includes('/values/propose')) return json(propose(url, JSON.parse(String(init?.body ?? (input instanceof Request ? await input.text() : '{}')))));
        if (url.includes('/api/transcriptions')) return json({ transcriptions: url.includes('offset=0') ? MEETINGS : [] });
        if (url.includes('/api/studio-documents')) return json({ documents: DOCUMENTS });
        return json({});
    });
});
afterEach(() => vi.restoreAllMocks());

function api(): TemplateFillApi {
    return {
        load: vi.fn().mockResolvedValue(DOC), save: vi.fn().mockResolvedValue(progress()), download: vi.fn().mockResolvedValue(undefined),
    } as unknown as TemplateFillApi;
}

describe('Let Bee fill in from a source', () => {
    it('marks each value Bee found as proposed, and saves only what the person confirms', async () => {
        propose.mockReturnValue({ source: { kind: 'meeting', name: 'Overleg De Vries' }, proposals: [{ key: 'client', value: 'De Vries BV' }, { key: 'date', value: '2026-12-01' }] });
        const a = api();
        show(<TemplateFillForm doc={DOC} api={a} place="editor" />);
        const u = userEvent.setup();
        await u.click(screen.getByTestId('fill-from-source'));
        const dialog = await screen.findByRole('dialog', { name: 'Let Bee fill in from a source' });
        expect(within(dialog).queryByText('Still running')).not.toBeInTheDocument();
        await u.click(await within(dialog).findByRole('radio', { name: 'Overleg De Vries' }));
        await u.click(within(dialog).getByRole('button', { name: 'Let Bee read it' }));
        await waitFor(() => expect(propose).toHaveBeenCalledWith(expect.stringContaining('/api/studio-documents/d1/values/propose'), { source: { kind: 'meeting', id: 'm1' } }));
        expect(await screen.findByTestId('fill-proposals-bar')).toHaveTextContent('Bee proposes 2 values from "Overleg De Vries"');
        const client = screen.getByTestId('fill-proposed-client');
        expect(client).toHaveTextContent('Proposed');
        expect(client).toHaveTextContent('De Vries BV');
        expect(screen.getByTestId('fill-proposed-date')).toHaveTextContent('2026-12-01');
        expect(screen.queryByTestId('fill-proposed-summary')).not.toBeInTheDocument();
        // Nothing is filled in until it is confirmed.
        expect(a.save).not.toHaveBeenCalled();
        await u.click(within(client).getByRole('button', { name: 'Confirm' }));
        expect(screen.queryByTestId('fill-proposed-client')).not.toBeInTheDocument();
        await waitFor(() => expect(a.save).toHaveBeenCalledWith('d1', expect.objectContaining({ client: 'De Vries BV' }), expect.anything()));
        await u.click(within(screen.getByTestId('fill-proposed-date')).getByRole('button', { name: 'Skip' }));
        expect(screen.queryByTestId('fill-proposed-date')).not.toBeInTheDocument();
    });

    it('confirms every proposal at once, and is offered in the editor only', async () => {
        propose.mockReturnValue({ source: { kind: 'document', name: 'Notes De Vries' }, proposals: [{ key: 'client', value: 'De Vries BV' }, { key: 'summary', value: 'Twee werkplekken.' }] });
        const a = api();
        const view = show(<TemplateFillForm doc={DOC} api={a} place="editor" />);
        const u = userEvent.setup();
        await u.click(screen.getByTestId('fill-from-source'));
        const dialog = await screen.findByRole('dialog');
        await u.click(within(dialog).getByRole('radio', { name: 'A document' }));
        await u.click(await within(dialog).findByRole('radio', { name: 'Notes De Vries' }));
        expect(within(dialog).queryByRole('radio', { name: 'This one' })).not.toBeInTheDocument();
        await u.click(within(dialog).getByRole('button', { name: 'Let Bee read it' }));
        await u.click(await screen.findByTestId('fill-confirm-all'));
        await waitFor(() => expect(a.save).toHaveBeenCalledWith('d1', expect.objectContaining({ client: 'De Vries BV', summary: 'Twee werkplekken.' }), expect.anything()));
        expect(screen.queryByTestId('fill-proposals-bar')).not.toBeInTheDocument();
        view.unmount();
        show(<TemplateFillForm doc={DOC} api={api()} place="chat" />);
        expect(screen.queryByTestId('fill-from-source')).not.toBeInTheDocument();
    });
});
