import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import WebResultsCard from './WebResultsCard';
import { OPEN_FILE_SIDE_EVENT } from '../sideFile/sideFileEvents';
import { API_BASE } from '@/utils/helpers';
import { setCurrentUser } from '@/utils/scopedStorage';

const own = (name: string) => `/api/storage/file/users/u1/images/${name}.png`;
const source = (i: number, over: Record<string, unknown> = {}) => ({
    url: `https://site${i % 3}.nl/page-${i}`, title: `Result ${i}`, host: `site${i % 3}.nl`, snippet: `Snippet about topic ${i}`,
    date: `2026-11-${String(10 + i).padStart(2, '0')}`, ...over,
});
const search = (n: number, over: Record<string, unknown> = {}) => ({
    query: 'bikes', mode: 'web', searchedAt: '2026-12-07T10:00:00.000Z',
    sources: Array.from({ length: n }, (_, i) => source(i, i === 0 ? { image: { url: own('a'), width: 640, height: 480 } } : {})),
    ...over,
});

const rows = () => within(screen.getByRole('list', { name: 'Sources' })).getAllByRole('listitem');
const titles = () => rows().map((r) => within(r).getAllByRole('link')[0].textContent);

describe('the web results card', () => {
    let fetchSpy: ReturnType<typeof vi.fn>;
    beforeEach(() => {
        localStorage.clear();
        setCurrentUser('u1');
        fetchSpy = vi.fn();
        vi.stubGlobal('fetch', fetchSpy);
    });
    afterEach(() => {
        cleanup();
        setCurrentUser(null);
        vi.unstubAllGlobals();
    });

    it('draws nothing without sources or photos', () => {
        const { container } = render(<WebResultsCard searches={[]} />);
        expect(container).toBeEmptyDOMElement();
        render(<WebResultsCard searches={[{ query: 'q', mode: 'web', searchedAt: '', sources: [] }]} />);
        expect(screen.queryByRole('region')).not.toBeInTheDocument();
    });

    it('opens compact: the counts, the first three sources and "Show all"', () => {
        render(<WebResultsCard searches={[search(8)]} />);
        const card = screen.getByRole('region', { name: 'Web results' });
        expect(within(card).getByRole('button', { name: /Web results/ })).toHaveAttribute('aria-expanded', 'true');
        expect(card).toHaveTextContent('8 sources');
        expect(card).toHaveTextContent('1 photo');
        expect(titles()).toEqual(['Result 0', 'Result 1', 'Result 2']);
        expect(within(card).getByRole('button', { name: 'Show all 8' })).toBeInTheDocument();
        expect(within(card).queryByRole('searchbox')).not.toBeInTheDocument();
    });

    it('keeps the compact rows to one line each: no snippet or picture until "Show all"', async () => {
        const user = userEvent.setup();
        render(<WebResultsCard searches={[search(5)]} />);
        expect(screen.queryByText('Snippet about topic 0')).not.toBeInTheDocument();
        expect(within(rows()[0]).queryByRole('img', { hidden: true })).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Show all 5' }));
        expect(screen.getByText('Snippet about topic 0')).toBeInTheDocument();
    });

    it('keeps the keyboard on the toggle when the list opens and closes, and on the filter after "Clear filters"', async () => {
        const user = userEvent.setup();
        render(<WebResultsCard searches={[search(8)]} />);
        const toggle = screen.getByRole('button', { name: 'Show all 8' });
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await user.click(toggle);
        expect(screen.getByRole('button', { name: 'Show fewer' })).toHaveFocus();
        expect(screen.getByRole('button', { name: 'Show fewer' })).toHaveAttribute('aria-expanded', 'true');
        const field = screen.getByRole('searchbox', { name: 'Filter sources' });
        await user.type(field, 'topic 1');
        await user.click(screen.getByRole('button', { name: 'Clear filters' }));
        expect(field).toHaveFocus();
        await user.click(screen.getByRole('button', { name: 'Show fewer' }));
        expect(screen.getByRole('button', { name: 'Show all 8' })).toHaveFocus();
    });

    it('names the photos when only photos are hidden, and opens on them', async () => {
        const user = userEvent.setup();
        const photos = Array.from({ length: 9 }, (_, i) => ({ url: own(`p${i}`), title: `Photo ${i}`, host: 'shop.nl' }));
        render(<WebResultsCard searches={[search(2, { photos })]} />);
        await user.click(screen.getByRole('button', { name: 'Show all 10 photos' }));
        expect(screen.getByRole('tab', { name: /Photos/ })).toHaveAttribute('aria-selected', 'true');
        expect(screen.getByRole('button', { name: 'Open photo: Photo 8 (shop.nl)' })).toBeInTheDocument();
    });

    it('a photo without a site is named by its title alone', () => {
        render(<WebResultsCard searches={[{ query: 'q', mode: 'images', searchedAt: '', sources: [], photos: [{ url: own('n'), title: 'Bare' }] }]} />);
        expect(screen.getByRole('button', { name: 'Open photo: Bare' })).toBeInTheDocument();
    });

    it('one result: that row, no controls and no "Show all"', () => {
        render(<WebResultsCard searches={[search(1)]} />);
        expect(titles()).toEqual(['Result 0']);
        expect(screen.queryByRole('button', { name: /Show all/ })).not.toBeInTheDocument();
        expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    });

    it('filters and sorts on the device: no request', async () => {
        const user = userEvent.setup();
        render(<WebResultsCard searches={[search(8)]} />);
        await user.click(screen.getByRole('button', { name: 'Show all 8' }));
        expect(rows()).toHaveLength(8);
        await user.type(screen.getByRole('searchbox', { name: 'Filter sources' }), 'topic 1');
        expect(titles()).toEqual(['Result 1']);
        expect(screen.getByRole('status')).toHaveTextContent('1 of 8 sources');
        await user.click(screen.getByRole('button', { name: 'Clear filters' }));
        await user.click(screen.getByRole('button', { name: /^site2\.nl/ }));
        expect(titles()).toEqual(['Result 2', 'Result 5']);
        expect(screen.getByRole('button', { name: /^site2\.nl/ })).toHaveAttribute('aria-pressed', 'true');
        await user.click(screen.getByRole('button', { name: 'Clear filters' }));
        await user.selectOptions(screen.getByRole('combobox', { name: 'Sort' }), 'newest');
        expect(titles()[0]).toBe('Result 7');
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('a filter that matches nothing says so and offers to clear it', async () => {
        const user = userEvent.setup();
        render(<WebResultsCard searches={[search(5)]} />);
        await user.click(screen.getByRole('button', { name: 'Show all 5' }));
        await user.type(screen.getByRole('searchbox', { name: 'Filter sources' }), 'nothing like this');
        expect(screen.getByText('No sources match')).toBeInTheDocument();
        expect(screen.getByRole('status')).toHaveTextContent('0 of 5 sources');
    });

    it('collapses from its header, and stays collapsed for the next card', async () => {
        const user = userEvent.setup();
        render(<WebResultsCard searches={[search(4)]} />);
        const header = screen.getByRole('button', { name: /Web results/ });
        await user.click(header);
        expect(header).toHaveAttribute('aria-expanded', 'false');
        expect(screen.queryByRole('list', { name: 'Sources' })).not.toBeInTheDocument();
        expect(header).toHaveTextContent('site0.nl');
        cleanup();
        render(<WebResultsCard searches={[search(4)]} />);
        expect(screen.getByRole('button', { name: /Web results/ })).toHaveAttribute('aria-expanded', 'false');
    });

    it('loads only the member\'s own stored pictures, and opens links in a new tab without a referrer', () => {
        render(<WebResultsCard searches={[search(3, { photos: [{ url: 'https://cdn.example/x.png', title: 'Hot link' }] })]} />);
        for (const img of document.querySelectorAll('img')) {
            expect(img.getAttribute('src')).toMatch(new RegExp(`^${API_BASE || ''}/api/storage/file/`));
        }
        expect(document.body.innerHTML).not.toContain('cdn.example');
        const link = within(rows()[0]).getAllByRole('link')[0];
        expect(link).toHaveAttribute('href', 'https://site0.nl/page-0');
        expect(link).toHaveAttribute('target', '_blank');
        expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    });

    it('a photo opens on the right, in the file panel', async () => {
        const user = userEvent.setup();
        const opened: unknown[] = [];
        const take = (e: Event) => { e.preventDefault(); opened.push((e as CustomEvent).detail); };
        window.addEventListener(OPEN_FILE_SIDE_EVENT, take);
        try {
            render(<WebResultsCard searches={[search(2)]} />);
            await user.click(screen.getByRole('button', { name: 'Open photo: Result 0 (site0.nl)' }));
            expect(opened).toEqual([{ name: 'Result 0', picture: `${API_BASE || ''}${own('a')}` }]);
        } finally {
            window.removeEventListener(OPEN_FILE_SIDE_EVENT, take);
        }
    });

    it('without a file panel the photo opens in the viewer', async () => {
        const user = userEvent.setup();
        render(<WebResultsCard searches={[search(2)]} />);
        await user.click(screen.getByRole('button', { name: 'Open photo: Result 0 (site0.nl)' }));
        expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    it('has no Photos tab without photos; an image search opens on its photos', async () => {
        const user = userEvent.setup();
        const plain = { ...search(5), sources: search(5).sources.map((s) => ({ ...s, image: undefined })) };
        render(<WebResultsCard searches={[plain]} />);
        await user.click(screen.getByRole('button', { name: 'Show all 5' }));
        expect(screen.queryByRole('tab', { name: /Photos/ })).not.toBeInTheDocument();
        cleanup();
        render(<WebResultsCard searches={[{ query: 'bikes', mode: 'images', searchedAt: '', sources: [], photos: [{ url: own('p'), title: 'Gazelle', host: 'shop.nl', pageUrl: 'https://shop.nl/g' }] }]} />);
        expect(screen.getByRole('button', { name: 'Open photo: Gazelle (shop.nl)' })).toBeInTheDocument();
        expect(screen.queryByRole('list', { name: 'Sources' })).not.toBeInTheDocument();
        expect(screen.getByRole('link', { name: /shop\.nl/ })).toHaveAttribute('href', 'https://shop.nl/g');
    });

    it('shows the photos tab next to the sources once expanded', async () => {
        const user = userEvent.setup();
        render(<WebResultsCard searches={[search(5)]} />);
        await user.click(screen.getByRole('button', { name: 'Show all 5' }));
        await user.click(screen.getByRole('tab', { name: /Photos/ }));
        expect(screen.getByRole('tabpanel')).toContainElement(screen.getByRole('button', { name: 'Open photo: Result 0 (site0.nl)' }));
    });

    it('a quick answer shows above the list with its source', () => {
        render(<WebResultsCard searches={[search(2, { answer: { title: 'Bikes', text: 'A bicycle with a motor', url: 'https://wiki.nl/b' } })]} />);
        expect(screen.getByText('A bicycle with a motor')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: /Source/ })).toHaveAttribute('href', 'https://wiki.nl/b');
    });
});
