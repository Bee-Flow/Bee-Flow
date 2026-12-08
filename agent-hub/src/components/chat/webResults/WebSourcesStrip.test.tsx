import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import WebSourcesStrip from './WebSourcesStrip';
import { OPEN_FILE_SIDE_EVENT } from '../sideFile/sideFileEvents';
import { answerWith as answer, besideTheChat, endSignedIn, own, searchOf, sourceOf, startSignedIn } from './webResults.fixture';
import { API_BASE } from '@/utils/helpers';

const source = sourceOf();
const search = searchOf(source);

const strip = () => screen.getByRole('region', { name: 'Sources' });
const tiles = () => within(strip()).getAllByRole('link');
const allButton = () => within(strip()).getByRole('button', { name: /^All sources/ });

describe('the web sources under an answer', () => {
    let fetchSpy: ReturnType<typeof vi.fn>;
    beforeEach(() => {
        localStorage.clear();
        fetchSpy = startSignedIn();
    });
    afterEach(() => {
        cleanup();
        endSignedIn();
    });

    it('draws nothing without sources or photos, and nothing where sources may not be shown', () => {
        const { container } = render(<WebSourcesStrip msg={answer([])} />);
        expect(container).toBeEmptyDOMElement();
        cleanup();
        render(<WebSourcesStrip msg={answer([{ query: 'q', mode: 'web', searchedAt: '', sources: [] }])} />);
        expect(screen.queryByRole('region')).not.toBeInTheDocument();
        cleanup();
        render(<WebSourcesStrip msg={answer([search(3)])} allowed={false} />);
        expect(screen.queryByRole('region')).not.toBeInTheDocument();
    });

    it('is one compact row: a few tiles and "All sources", with no filters, snippets or folding header', () => {
        render(<WebSourcesStrip msg={answer([search(8)])} />);
        expect(tiles().map((a) => a.getAttribute('href'))).toEqual([0, 1, 2, 3, 4].map((i) => `https://site${i}.nl/page-${i}`));
        expect(tiles()[1]).toHaveTextContent('site1.nl');
        expect(tiles()[1]).toHaveTextContent('Result 1');
        expect(allButton()).toHaveTextContent('8 sources · 1 photo');
        expect(within(strip()).getAllByRole('list')).toHaveLength(1);
        expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
        expect(screen.queryByText('Snippet about topic 0')).not.toBeInTheDocument();
        expect(screen.queryByText(/^“bikes”$/)).not.toBeInTheDocument();
        expect(within(strip()).queryByRole('button', { expanded: true })).not.toBeInTheDocument();
    });

    it('a tile opens the page in a new tab without a referrer; the site\'s icon is a stored copy; without one, a mark of its own letters; nothing is loaded from another host', () => {
        const sources = [source(0, { image: { url: own('a'), width: 640, height: 480 } }), source(1, { icon: own('web-icon-1') }), source(2), source(3, { icon: 'https://site3.nl/favicon.ico' })];
        render(<WebSourcesStrip msg={answer([search(4, { sources, photos: [{ url: 'https://cdn.example/x.png', title: 'Hot link' }] })])} />);
        const tile = tiles()[1]!;
        expect(tile).toHaveAttribute('target', '_blank');
        expect(tile).toHaveAttribute('rel', 'noopener noreferrer');
        expect(tile).toHaveAccessibleDescription('(opens in a new tab)');
        const icon = tile.querySelector('img')!;
        expect(icon).toHaveAttribute('src', `${API_BASE || ''}${own('web-icon-1')}`);
        expect(icon).toHaveAttribute('alt', '');
        expect(tile.querySelector('[data-site-mark]')).toBeNull();
        for (const without of [tiles()[2]!, tiles()[3]!]) {
            expect(without.querySelector('[data-site-mark]')).toHaveTextContent('Si');
            expect(without.querySelector('img')).toBeNull();
        }
        const pictures = [...document.querySelectorAll('img')];
        expect(pictures).toHaveLength(2);
        for (const img of pictures) expect(img.getAttribute('src')).toMatch(new RegExp(`^${API_BASE || ''}/api/storage/file/`));
        expect(document.body.innerHTML).not.toContain('cdn.example');
        expect(document.body.innerHTML).not.toContain('favicon');
        expect(document.querySelector('link[rel~="icon"]')).toBeNull();
        expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('an icon that does not load gives way to the mark of the site\'s letters', () => {
        render(<WebSourcesStrip msg={answer([search(2, { sources: [source(0, { icon: own('web-icon-0') }), source(1)] })])} />);
        const tile = tiles()[0]!;
        expect(tile.querySelector('[data-site-mark]')).toBeNull();
        fireEvent.error(tile.querySelector('img')!);
        expect(tile.querySelector('img')).toBeNull();
        expect(tile.querySelector('[data-site-mark]')).toHaveTextContent('Si');
    });

    it('once the finished answer cites sources, the row shows only those, marked cited; "All sources" still counts every one', () => {
        render(<WebSourcesStrip msg={answer([search(8)], { content: 'See [this](https://www.site6.nl/page-6) and https://site2.nl/page-2.' })} />);
        expect(tiles().map((a) => a.getAttribute('href'))).toEqual([2, 6].map((i) => `https://site${i}.nl/page-${i}`));
        expect(tiles()[0]).toHaveTextContent('Cited');
        expect(tiles()[1]).toHaveTextContent('Cited');
        expect(allButton()).toHaveTextContent('8 sources');
    });

    it('a source a card of the answer links to is cited too', () => {
        const card = [{ updateComponents: { surfaceId: 's1', components: [{ id: 'link', component: 'Link', url: 'https://site3.nl/page-3', text: 'site3.nl' }] } }];
        render(<WebSourcesStrip msg={answer([search(6)], { content: 'From https://site1.nl/page-1.', a2ui: card })} />);
        expect(tiles().map((a) => a.getAttribute('href'))).toEqual([1, 3].map((i) => `https://site${i}.nl/page-${i}`));
        expect(tiles()[1]).toHaveTextContent('Cited');
    });

    it('shows only the tiles that fit whole beside "All sources"; the rest stay one click away', () => {
        const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
            return this.dataset.testid === 'web-sources-strip' ? 600 : 0;
        });
        const allWidth = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
            return this.dataset.testid === 'web-sources-all' ? 150 : 0;
        });
        try {
            render(<WebSourcesStrip msg={answer([search(8)])} />);
            expect(tiles().map((a) => a.getAttribute('href'))).toEqual(['https://site0.nl/page-0', 'https://site1.nl/page-1']);
            expect(allButton()).toHaveTextContent('8 sources');
        } finally {
            width.mockRestore();
            allWidth.mockRestore();
        }
    });

    it('a finished answer that cites two of six sources shows two tiles', () => {
        render(<WebSourcesStrip msg={answer([search(6)], { content: 'From https://site1.nl/page-1 and https://site4.nl/page-4.' })} />);
        expect(tiles()).toHaveLength(2);
        expect(allButton()).toHaveTextContent('6 sources');
    });

    it('an answer that cites nothing keeps the row as it was, with at most three tiles of one site', () => {
        const oneSite = Array.from({ length: 5 }, (_, i) => ({ url: `https://reviews.example/p${i}`, title: `Review ${i}`, host: 'reviews.example' }));
        render(<WebSourcesStrip msg={answer([{ query: 'q', mode: 'web', searchedAt: '', sources: [...oneSite, source(7)] }])} />);
        expect(tiles().map((a) => a.getAttribute('href'))).toEqual(['https://reviews.example/p0', 'https://reviews.example/p1', 'https://reviews.example/p2', 'https://site7.nl/page-7']);
    });

    it('while the answer is written the row keeps the search order: nothing is called cited yet', () => {
        render(<WebSourcesStrip msg={answer([search(4)], { isStreaming: true, content: 'See https://site3.nl/page-3' })} />);
        expect(tiles().map((a) => a.getAttribute('href'))).toEqual([0, 1, 2, 3].map((i) => `https://site${i}.nl/page-${i}`));
        expect(strip()).not.toHaveTextContent('Cited');
    });

    it('one result: that tile alone, nothing to open', () => {
        render(<WebSourcesStrip msg={answer([{ ...search(1), sources: [source(0)] }])} />);
        expect(tiles()).toHaveLength(1);
        expect(within(strip()).queryByRole('button')).not.toBeInTheDocument();
    });

    it('a page the answer read by its address, which no search listed, is a source too', () => {
        const read = { name: 'read_url', args: { url: 'https://docs.example/guide' }, status: 'done', sources: [{ title: '', url: 'https://docs.example/guide' }] };
        const listed = { name: 'agent_search', args: { query: 'bikes' }, status: 'done', sources: [{ title: 'Result 0', url: 'https://site0.nl/page-0' }] };
        render(<WebSourcesStrip msg={answer([search(2)], { toolHistory: [listed, read] })} />);
        expect(tiles().map((a) => a.getAttribute('href'))).toEqual(['https://site0.nl/page-0', 'https://site1.nl/page-1', 'https://docs.example/guide']);
        expect(allButton()).toHaveTextContent('3 sources');
    });

    it('"All sources" opens everything on the right of the chat, where a file opens', async () => {
        const user = userEvent.setup();
        const beside = besideTheChat();
        try {
            const searches = [search(8)];
            render(<WebSourcesStrip msg={answer(searches, { content: 'See https://site2.nl/page-2' })} />);
            await user.click(allButton());
            expect(beside.opened).toHaveLength(1);
            expect(beside.opened[0]).toMatchObject({ name: 'Sources', webSources: { title: 'Sources', answer: 'See https://site2.nl/page-2' } });
            const target = (beside.opened[0] as { webSources: { searches: Array<{ sources: unknown[] }>; key: string } }).webSources;
            expect(target.searches[0]!.sources).toHaveLength(8);
            expect(target.key).toContain('bikes');
            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        } finally {
            beside.done();
        }
    });

    it('where the chat has no place beside it (an incognito chat), everything opens in a drawer on the right', async () => {
        const user = userEvent.setup();
        // The chat shell still hears the request, but shows no panel: nothing is hosted.
        const take = (e: Event) => e.preventDefault();
        window.addEventListener(OPEN_FILE_SIDE_EVENT, take);
        try {
            render(<WebSourcesStrip msg={answer([search(8)])} />);
            await user.click(allButton());
            const drawer = screen.getByRole('dialog', { name: 'Sources' });
            expect(drawer.querySelector('[data-side="right"]')).not.toBeNull();
            expect(within(within(drawer).getByRole('list', { name: 'Sources' })).getAllByRole('listitem')).toHaveLength(8);
            expect(within(drawer).getByText('Snippet about topic 7')).toBeInTheDocument();
        } finally {
            window.removeEventListener(OPEN_FILE_SIDE_EVENT, take);
        }
    });

    it('an answer with photos only shows them as thumbnails; one opens on the right, as a picture of the chat', async () => {
        const user = userEvent.setup();
        const beside = besideTheChat();
        try {
            const photos = Array.from({ length: 9 }, (_, i) => ({ url: own(`p${i}`), title: `Photo ${i}`, host: 'shop.nl' }));
            render(<WebSourcesStrip msg={answer([{ query: 'bikes', mode: 'images', searchedAt: '', sources: [], photos }])} />);
            const row = screen.getByRole('region', { name: 'Photos' });
            expect(within(row).getAllByRole('button', { name: /^Open photo/ })).toHaveLength(6);
            expect(within(row).getByRole('button', { name: /^All photos/ })).toHaveTextContent('9 photos');
            await user.click(within(row).getByRole('button', { name: 'Open photo: Photo 1 (shop.nl)' }));
            // The picture carries the photos it came from: the panel on the right offers the way back to them.
            expect(beside.opened).toEqual([{ name: 'Photo 1', picture: `${API_BASE || ''}${own('p1')}`, webSources: expect.objectContaining({ title: 'Photos' }) }]);
        } finally {
            beside.done();
        }
    });

    it('without a place beside the chat a photo opens in the viewer', async () => {
        const user = userEvent.setup();
        render(<WebSourcesStrip msg={answer([{ query: 'q', mode: 'images', searchedAt: '', sources: [], photos: [{ url: own('n'), title: 'Bare' }] }])} />);
        await user.click(screen.getByRole('button', { name: 'Open photo: Bare' }));
        expect(screen.getByRole('dialog')).toBeInTheDocument();
    });

    it('a card stored before sites, dates and pictures were kept still shows', () => {
        render(<WebSourcesStrip msg={answer([{ query: 'old', sources: [{ url: 'https://old.example/a', title: 'Old result', host: 'old.example' }, { url: 'javascript:alert(1)', title: 'Bad' }] }])} />);
        expect(tiles().map((a) => a.getAttribute('href'))).toEqual(['https://old.example/a']);
    });
});
