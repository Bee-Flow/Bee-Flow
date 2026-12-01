// The Library of a project (./LibraryTab.tsx): two parts that say how they differ, and a filter that shows one. The
// parts are the real ones; the API answers through a stubbed fetch with an empty project.
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { withQueryClient } from '@/test/queryWrapper';
import { tabProps } from './contentTestKit';
import LibraryTab from './LibraryTab';

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ documents: [], notebooks: [], files: [], knowledgeBases: [], members: [], people: {}, groups: {}, folders: [] })));
});
afterEach(() => { vi.unstubAllGlobals(); });

const renderLibrary = () => {
    render(withQueryClient(<LibraryTab {...tabProps('editor', { onOpenSub: vi.fn(), onNavigate: vi.fn() })} />));
    return userEvent.setup();
};

describe('LibraryTab', () => {
    it('holds the documents and the reference for Bee, each saying what it is for', async () => {
        renderLibrary();
        expect(screen.getByText('Everything this project works with. Bee can read all of it.')).toBeInTheDocument();
        expect(screen.getByRole('heading', { level: 2, name: 'Documents' })).toBeInTheDocument();
        expect(screen.getByText(/What you work on together: documents, notebooks and spreadsheets/)).toBeInTheDocument();
        expect(screen.getByRole('heading', { level: 2, name: 'Reference for Bee' })).toBeInTheDocument();
        expect(screen.getByText(/What Bee looks things up in\. Nobody edits these here/)).toBeInTheDocument();
        expect(await screen.findByTestId('project-documents-tab')).toBeInTheDocument();
    });

    it('shows one part at a time when asked', async () => {
        const user = renderLibrary();
        await user.click(screen.getByRole('radio', { name: 'Reference for Bee' }));
        expect(screen.queryByTestId('project-library-documents')).toBeNull();
        expect(screen.getByTestId('project-reference-section')).toBeInTheDocument();
        await user.click(screen.getByRole('radio', { name: 'Documents' }));
        expect(screen.getByTestId('project-library-documents')).toBeInTheDocument();
        expect(screen.queryByTestId('project-reference-section')).toBeNull();
    });
});
