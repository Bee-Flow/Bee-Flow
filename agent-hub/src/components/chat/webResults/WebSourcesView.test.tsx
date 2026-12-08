import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSourcesView } from './WebSourcesView';
import { besideTheChat, endSignedIn, own, searchOf, sourceOf, startSignedIn } from './webResults.fixture';
import { readWebSearches } from './webResultsModel';
import { API_BASE } from '@/utils/helpers';

const source = sourceOf(3);
const stored = searchOf(source);
const search = (n: number, over: Record<string, unknown> = {}) => readWebSearches([stored(n, over)]);

const rows = () => within(screen.getByRole('list', { name: 'Sources' })).getAllByRole('listitem');
const titles = () => rows().map((r) => within(r).getAllByRole('link')[0]!.textContent);
const choose = async (user: ReturnType<typeof userEvent.setup>, menu: string, item: RegExp | string) => {
    await user.click(screen.getByRole('button', { name: menu }));
    await user.click(screen.getByRole('menuitemradio', { name: item }));
};

describe('the full view of an answer\'s web sources', () => {
    let fetchSpy: ReturnType<typeof vi.fn>;
    beforeEach(() => { fetchSpy = startSignedIn(); });
    afterEach(() => {
        cleanup();
        endSignedIn();
    });

    it('a source row: the site\'s mark and name with the date on one quiet line, the title as the link, the snippet without that date', () => {
        const cards = search(1, { sources: [source(0, { site: 'Site Zero', date: '2026-12-07', snippet: '7 dec 2026 — The news of today' })] });
        render(<WebSourcesView cards={cards} answer="" />);
        const row = rows()[0]!;
        expect(row.querySelector('[data-site-mark]')).toHaveTextContent('Si');
        expect(row).toHaveTextContent('Site Zero · 7 Dec 2026');
        const link = within(row).getByRole('link', { name: 'Result 0' });
        expect(link).toHaveAttribute('href', 'https://site0.nl/page-0');
        expect(link).toHaveAttribute('target', '_blank');
        expect(link).toHaveAttribute('rel', 'noopener noreferrer');
        expect(link).toHaveAccessibleDescription('(opens in a new tab)');
        expect(within(row).getByText('The news of today')).toBeInTheDocument();
        expect(row).not.toHaveTextContent('7 dec 2026 —');
        expect(row.querySelector('img')).toBeNull();
    });

    it('a source row shows the stored icon of its site in place of the letters; another host\'s address is never an icon', () => {
        const cards = search(2, { sources: [source(0, { icon: own('web-icon-0') }), source(1, { icon: 'https://site1.nl/favicon.ico' })] });
        render(<WebSourcesView cards={cards} answer="" />);
        const icon = rows()[0]!.querySelector('img')!;
        expect(icon).toHaveAttribute('src', `${API_BASE || ''}${own('web-icon-0')}`);
        expect(icon).toHaveAttribute('alt', '');
        expect(rows()[0]!.querySelector('[data-site-mark]')).toBeNull();
        expect(rows()[1]!.querySelector('[data-site-mark]')).toHaveTextContent('Si');
        expect(document.body.innerHTML).not.toContain('favicon');
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('few sources from one search, each site once: the list and its count, no control that would change nothing', () => {
        render(<WebSourcesView cards={search(3, { sources: [0, 1, 2].map((i) => source(i, { date: '2026-12-01' })) })} answer="" />);
        expect(rows()).toHaveLength(3);
        expect(screen.getByRole('status')).toHaveTextContent('3 sources');
        expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
        expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
        expect(screen.queryByRole('button')).not.toBeInTheDocument();
        expect(screen.queryByRole('tab')).not.toBeInTheDocument();
    });

    it('the sources the answer cites are marked and lead the list', () => {
        render(<WebSourcesView cards={search(5)} answer="As [reported](https://site0.nl/page-3)." />);
        expect(titles()).toEqual(['Result 3', 'Result 0', 'Result 1', 'Result 2', 'Result 4']);
        expect(within(rows()[0]!).getByText('Cited')).toBeInTheDocument();
        expect(within(rows()[1]!).queryByText('Cited')).not.toBeInTheDocument();
    });

    it('filters by text, by site and by order on the device: one menu for the sites, no request', async () => {
        const user = userEvent.setup();
        render(<WebSourcesView cards={search(8)} answer="" />);
        const field = screen.getByRole('searchbox', { name: 'Filter sources' });
        await user.type(field, 'topic 1');
        expect(titles()).toEqual(['Result 1']);
        expect(screen.getByRole('status')).toHaveTextContent('1 of 8 sources');
        await user.click(screen.getByRole('button', { name: 'Clear filters' }));
        expect(field).toHaveFocus();
        expect(rows()).toHaveLength(8);

        // The sites are one menu with their counts, not a chip each.
        expect(screen.queryByRole('button', { name: /^site2\.nl/ })).not.toBeInTheDocument();
        await choose(user, 'All sites', /^site2\.nl, 2$/);
        expect(titles()).toEqual(['Result 2', 'Result 5']);
        expect(screen.getByRole('button', { name: 'site2.nl' })).toBeInTheDocument();
        await choose(user, 'site2.nl', 'All sites');

        await choose(user, 'Relevance', 'Newest first');
        expect(titles()[0]).toBe('Result 7');
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('a filter that matches nothing says so and offers to clear it', async () => {
        const user = userEvent.setup();
        render(<WebSourcesView cards={search(8)} answer="" />);
        await user.type(screen.getByRole('searchbox', { name: 'Filter sources' }), 'nothing like this');
        expect(screen.getByText('No sources match')).toBeInTheDocument();
        expect(screen.getByRole('status')).toHaveTextContent('0 of 8 sources');
        expect(screen.getByRole('button', { name: 'Clear filters' })).toBeInTheDocument();
    });

    it('the searches of the answer are a list of their own: one of them, or all', async () => {
        const user = userEvent.setup();
        const cards = [...search(3), ...search(2, { query: 'bike prices', sources: [source(1), source(9)] })];
        render(<WebSourcesView cards={cards} answer="" />);
        const searches = screen.getByRole('radiogroup', { name: 'Searches' });
        expect(within(searches).getAllByRole('radio').map((r) => r.textContent)).toEqual(['All searches4', '“bikes”3', '“bike prices”2']);
        expect(within(searches).getByRole('radio', { name: /All searches/ })).toBeChecked();
        await user.click(within(searches).getByRole('radio', { name: /bike prices/ }));
        expect(titles()).toEqual(['Result 1', 'Result 9']);
        expect(within(searches).getByRole('radio', { name: /bike prices/ })).toBeChecked();
        // The arrow keys move through the searches, as in any group of choices.
        await user.keyboard('{ArrowUp}');
        expect(within(searches).getByRole('radio', { name: /“bikes”/ })).toBeChecked();
        // Result 1 was found by both searches, so it leads.
        expect(titles()).toEqual(['Result 1', 'Result 0', 'Result 2']);
    });

    it('offers a period and an order by date only where the dates differ enough to matter', () => {
        const undated = search(8, { sources: Array.from({ length: 8 }, (_, i) => source(i, { date: undefined })) });
        render(<WebSourcesView cards={undated} answer="" />);
        expect(screen.queryByRole('button', { name: 'Any time' })).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Relevance' })).toBeInTheDocument();
        cleanup();
        const recent = new Date().toISOString().slice(0, 10);
        render(<WebSourcesView cards={search(3, { sources: [source(0, { date: recent }), source(1, { date: '2020-01-01' }), source(2, { date: '2019-01-01' })] })} answer="" />);
        expect(screen.getByRole('button', { name: 'Any time' })).toBeInTheDocument();
    });

    it('"With photo" and "PDF" are toggles, offered only when some sources have one and some do not', async () => {
        const user = userEvent.setup();
        render(<WebSourcesView cards={search(4, { sources: [source(0, { image: { url: own('a'), width: 640, height: 480 } }), source(1, { kind: 'pdf' }), source(2), source(3)] })} answer="" />);
        const pdf = screen.getByRole('button', { name: 'PDF' });
        expect(pdf).toHaveAttribute('aria-pressed', 'false');
        await user.click(pdf);
        expect(pdf).toHaveAttribute('aria-pressed', 'true');
        expect(titles()).toEqual(['Result 1']);
        await user.click(pdf);
        await user.click(screen.getByRole('button', { name: 'With photo' }));
        expect(titles()).toEqual(['Result 0']);
        cleanup();
        render(<WebSourcesView cards={search(2, { sources: [source(0, { kind: 'pdf' }), source(1, { kind: 'pdf' })] })} answer="" />);
        expect(screen.queryByRole('button', { name: 'PDF' })).not.toBeInTheDocument();
    });

    it('the photos are a tab of their own: a grid, each with its page; one opens beside the chat with the way back', async () => {
        const user = userEvent.setup();
        const beside = besideTheChat();
        try {
            const cards = search(5, { photos: [{ url: own('g'), title: 'Gazelle', host: 'shop.nl', pageUrl: 'https://shop.nl/g' }] });
            const from = { key: 'k', title: 'Sources', searches: cards, answer: '' };
            render(<WebSourcesView cards={cards} answer="" from={from} />);
            expect(screen.getByRole('tab', { name: /Sources/ })).toHaveAttribute('aria-selected', 'true');
            await user.click(screen.getByRole('tab', { name: /Photos/ }));
            const grid = within(screen.getByRole('tabpanel')).getByRole('list', { name: 'Photos' });
            expect(within(grid).getAllByRole('listitem')).toHaveLength(2);
            expect(within(grid).getByRole('link', { name: 'shop.nl' })).toHaveAttribute('href', 'https://shop.nl/g');
            await user.click(within(grid).getByRole('button', { name: 'Open photo: Gazelle (shop.nl)' }));
            expect(beside.opened).toEqual([{ name: 'Gazelle', picture: `${API_BASE || ''}${own('g')}`, webSources: from }]);
        } finally {
            beside.done();
        }
    });

    it('photos only: the grid, no tabs and no list of sources', () => {
        render(<WebSourcesView cards={readWebSearches([{ query: 'bikes', mode: 'images', searchedAt: '', sources: [], photos: [{ url: own('p'), title: 'Gazelle', host: 'shop.nl' }] }])} answer="" />);
        expect(screen.getByRole('button', { name: 'Open photo: Gazelle (shop.nl)' })).toBeInTheDocument();
        expect(screen.queryByRole('tab')).not.toBeInTheDocument();
        expect(screen.queryByRole('list', { name: 'Sources' })).not.toBeInTheDocument();
    });

    it('a quick answer shows above the list with its source', () => {
        render(<WebSourcesView cards={search(2, { answer: { title: 'Bikes', text: 'A bicycle with a motor', url: 'https://wiki.nl/b' } })} answer="" />);
        expect(screen.getByText('A bicycle with a motor')).toBeInTheDocument();
        expect(screen.getByRole('link', { name: /Source/ })).toHaveAttribute('href', 'https://wiki.nl/b');
    });
});
