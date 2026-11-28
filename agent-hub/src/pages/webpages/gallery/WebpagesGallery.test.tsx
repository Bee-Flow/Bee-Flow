// The Toolbox's Webpages gallery (./WebpagesGallery.tsx): the describe box for
// someone who may make pages, then a card per page with its real thumbnail or
// a calm tile, its home only when shared, and the date in the reader's format.
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { WebpageRow } from '@/api/webpageEditorTypes';
import WebpagesGallery, { type WebpagesGalleryProps } from './WebpagesGallery';

vi.mock('../SourcePicker', () => ({ default: () => null }));

const ROWS: WebpageRow[] = [
    { id: 'w1', userId: 'me', name: 'Quote status', tagline: 'Customers look up their quote', thumbnailSha: 'abc', updatedAt: '2026-11-03T10:00:00Z', isPublished: false, sharedGroups: [] },
    { id: 'w2', userId: 'me', name: 'Holiday planner', updatedAt: '2026-10-01T10:00:00Z', isPublished: true, sharedGroups: [] },
    { id: 'w3', userId: 'someone', name: 'Price list', updatedAt: '2026-09-01T10:00:00Z', isPublished: true, sharedGroups: ['g1', 'g2'], publicShareCount: 0 },
];

function renderGallery(over: Partial<WebpagesGalleryProps> = {}) {
    const props: WebpagesGalleryProps = {
        webpages: ROWS, loading: false, loadingWebpageId: null, error: null, onDismissError: vi.fn(),
        currentUserId: 'me', canCreate: true, onBuild: vi.fn(async () => {}), building: false,
        onOpen: vi.fn(), onEditCode: vi.fn(), onDuplicate: vi.fn(), onRename: vi.fn(), onDelete: vi.fn(),
        ...over,
    };
    render(<WebpagesGallery {...props} />);
    return { props, user: userEvent.setup() };
}

const card = (name: string) => screen.getByText(name).closest('[data-testid="webpage-card"]') as HTMLElement;

describe('the Webpages gallery', () => {
    it('shows the real thumbnail when there is one, a calm tile without an emoji when not', () => {
        renderGallery();
        expect(within(card('Quote status')).getByTestId('webpage-card-thumbnail').getAttribute('src')).toContain('/api/webpages/w1/thumbnail?v=abc');
        const tile = within(card('Holiday planner')).getByTestId('webpage-card-tile');
        expect(tile.querySelector('svg')).not.toBeNull();
        expect(tile.textContent).toBe('');
    });

    it('says where a page lives only when it is shared: no "Private" on your own', () => {
        renderGallery();
        expect(within(card('Quote status')).queryByTestId('home-chip')).toBeNull();
        expect(within(card('Holiday planner')).getByTestId('home-chip')).toHaveTextContent('Whole organisation');
        expect(within(card('Price list')).getByTestId('home-chip')).toHaveTextContent('Shared with 2');
        expect(screen.queryByText('Private')).toBeNull();
    });

    it('shows one line of what a page is for, and when it last changed, as a date', () => {
        renderGallery();
        expect(within(card('Quote status')).getByText('Customers look up their quote')).toBeInTheDocument();
        expect(within(card('Quote status')).getByText('Changed 3 Nov 2026')).toBeInTheDocument();
    });

    it('opens a page with a click on its card', async () => {
        const { props, user } = renderGallery();
        await user.click(within(card('Quote status')).getByRole('button', { name: /^Quote status/ }));
        expect(props.onOpen).toHaveBeenCalledWith('w1');
    });

    it('filters from the toolbar search, on name and description', async () => {
        const { user } = renderGallery();
        await user.type(screen.getByRole('searchbox', { name: 'Search webpages…' }), 'customers');
        expect(screen.getByText('Quote status')).toBeInTheDocument();
        expect(screen.queryByText('Holiday planner')).toBeNull();
        await user.clear(screen.getByRole('searchbox', { name: 'Search webpages…' }));
        await user.type(screen.getByRole('searchbox', { name: 'Search webpages…' }), 'nothing like it');
        expect(screen.getByTestId('webpages-no-match')).toHaveTextContent('No webpages match “nothing like it”.');
    });

    it('builds from a description: an example only fills the box', async () => {
        const { props, user } = renderGallery();
        await user.click(screen.getByRole('button', { name: 'Status page on a table' }));
        expect(props.onBuild).not.toHaveBeenCalled();
        const box = screen.getByRole('textbox', { name: 'Describe the page you want' });
        const brief = (box as HTMLTextAreaElement).value;
        expect(brief).toMatch(/status page/i);
        await user.click(screen.getByRole('button', { name: 'Build' }));
        expect(props.onBuild).toHaveBeenCalledWith({ prompt: brief.trim(), sources: [] });
        // The page exists: the box is ready for the next one.
        expect(box).toHaveValue('');
    });

    it('offers the owner Rename, Duplicate, Edit code (Advanced) and Delete; a reader only what they can do', async () => {
        const { user } = renderGallery();
        await user.click(within(card('Quote status')).getByRole('button', { name: 'More for Quote status' }));
        expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Rename', 'Duplicate', 'Edit code', 'Delete']);
        await user.keyboard('{Escape}');
        await user.click(within(card('Price list')).getByRole('button', { name: 'More for Price list' }));
        expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Duplicate']);
    });

    it('a calm empty state: what a webpage is for the maker, where shared ones appear for a reader', () => {
        renderGallery({ webpages: [] });
        expect(screen.getByTestId('webpages-empty')).toHaveTextContent('Describe it above.');
        expect(screen.queryByRole('searchbox')).toBeNull();
    });

    it('gives a reader no describe box and an empty state that says who switches it on', () => {
        renderGallery({ webpages: [], canCreate: false });
        expect(screen.queryByTestId('webpages-build-bar')).toBeNull();
        expect(screen.getByTestId('webpages-empty')).toHaveTextContent('Webpages your colleagues share with you appear here.');
        expect(screen.getByTestId('webpages-empty')).toHaveTextContent('administrator');
    });
});
