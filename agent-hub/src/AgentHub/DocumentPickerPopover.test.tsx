import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '../api/client';
import { queryWrapper } from '../test/queryWrapper';
import DocumentPickerPopover from './DocumentPickerPopover';

vi.mock('../api/client', () => ({ apiClient: { get: vi.fn(), post: vi.fn() } }));
const get = vi.mocked(apiClient.get);
const post = vi.mocked(apiClient.post);

const DOCS = [
    { id: 'd1', name: 'Plan', docType: 'page', updatedAt: new Date().toISOString() },
    { id: 'd2', name: 'Budget', docType: 'sheet' },
];

function setup(withFiles = false) {
    const onClose = vi.fn();
    const onSelect = vi.fn();
    const onPickFile = vi.fn();
    render(
        <DocumentPickerPopover anchorRef={{ current: null }} open onClose={onClose} onSelect={onSelect} onPickFile={withFiles ? onPickFile : undefined} />,
        { wrapper: queryWrapper() },
    );
    return { onClose, onSelect, onPickFile };
}

beforeEach(() => { get.mockResolvedValue({ documents: DOCS }); post.mockResolvedValue({ document: { id: 'new1' } }); });
afterEach(() => { vi.clearAllMocks(); });

describe('DocumentPickerPopover', () => {
    it('lists documents, focuses the search and states Bee scope', async () => {
        setup();
        expect(await screen.findByText('Plan')).toBeTruthy();
        expect(screen.getByText('Budget')).toBeTruthy();
        expect(document.activeElement).toBe(screen.getByRole('textbox'));
        expect(screen.getByText('Bee only reads the document you open here.')).toBeTruthy();
        expect(get).toHaveBeenCalledWith('/api/studio-documents', expect.objectContaining({
            query: { kind: 'document', sort: 'updated', limit: 50 },
        }));
    });

    it('beside the chat it is Documents itself: its files too, found by name, in the words and glyphs of the Documents page', async () => {
        get.mockResolvedValue({ documents: [
            { id: 'f1', name: 'Geschiedenis-van-AI.pptx', docType: 'file', file: { family: 'powerpoint', format: 'pptx', version: 9, size: 1 }, updatedAt: new Date().toISOString() },
            { id: 'f2', name: 'logo.png', docType: 'file', file: { family: 'picture', format: 'png', version: 1, size: 1 } },
            { id: 'd1', name: 'Plan', docType: 'page' },
        ] });
        const user = userEvent.setup();
        const { onPickFile, onSelect, onClose } = setup(true);
        expect(await screen.findByTitle('Geschiedenis-van-AI.pptx')).toBeTruthy();
        expect(screen.getByRole('dialog', { name: 'From Documents' })).toBeTruthy();
        expect(screen.getByText(/^PowerPoint · today \d/)).toBeTruthy();
        expect(screen.getByText('Picture')).toBeTruthy();
        expect(screen.getByText('Bee Flow text')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'New page' })).toBeNull();
        expect(get).toHaveBeenCalledWith('/api/studio-documents', expect.objectContaining({
            query: { kind: 'document', files: '1', sort: 'updated', limit: 50 },
        }));
        await user.type(screen.getByRole('textbox', { name: 'Search by name' }), 'logo');
        await waitFor(() => expect(get).toHaveBeenLastCalledWith('/api/studio-documents', expect.objectContaining({
            query: { kind: 'document', files: '1', sort: 'updated', limit: 50, query: 'logo' },
        })));
        await user.click(screen.getByTitle('logo.png'));
        expect(onPickFile).toHaveBeenCalledWith(expect.objectContaining({ id: 'f2', name: 'logo.png' }));
        expect(onSelect).not.toHaveBeenCalled();
        expect(onClose).toHaveBeenCalled();
    });

    it('a search that finds nothing says so with the search', async () => {
        const user = userEvent.setup();
        setup(true);
        await screen.findByText('Plan');
        get.mockResolvedValue({ documents: [] });
        await user.type(screen.getByRole('textbox'), 'zzz');
        expect(await screen.findByText('Nothing found for ‘zzz’.')).toBeTruthy();
    });

    it('searches with a query param', async () => {
        const user = userEvent.setup();
        setup();
        await screen.findByText('Plan');
        await user.type(screen.getByRole('textbox'), 'bud');
        await waitFor(() => expect(get).toHaveBeenLastCalledWith('/api/studio-documents', expect.objectContaining({
            query: { kind: 'document', sort: 'updated', limit: 50, query: 'bud' },
        })));
    });

    it('choosing a row selects it and closes', async () => {
        const user = userEvent.setup();
        const { onSelect, onClose } = setup();
        await user.click(await screen.findByText('Budget'));
        expect(onSelect).toHaveBeenCalledWith('d2');
        expect(onClose).toHaveBeenCalled();
    });

    it('a notebook is handed over as a notebook reference (a notebook id is no document id)', async () => {
        get.mockResolvedValue({ documents: [{ id: 'nb1', name: 'Regulations', docType: 'notebook' }] });
        const user = userEvent.setup();
        const { onSelect, onClose } = setup();
        await user.click(await screen.findByTitle('Regulations'));
        expect(onSelect).toHaveBeenCalledWith('notebook/nb1');
        expect(onClose).toHaveBeenCalled();
    });

    it('Escape closes', async () => {
        const user = userEvent.setup();
        const { onClose } = setup();
        await screen.findByText('Plan');
        await user.keyboard('{Escape}');
        expect(onClose).toHaveBeenCalled();
    });
});
