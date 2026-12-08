// What the tests of an answer's web sources share: stored pictures, sources and searches as the server stores them,
// an answer that holds them, a stand-in for the chat shell that opens things beside the chat, and a file panel state.
import { vi } from 'vitest';
import type { SideFileState, SideFileTarget } from '@/AgentHub/useSideFileState';
import { setCurrentUser } from '@/utils/scopedStorage';
import { hostSidePanel, OPEN_FILE_SIDE_EVENT } from '../sideFile/sideFileEvents';
import type { WebSearchCard } from './webResultsModel';

type Over = Record<string, unknown>;

/** The member's own stored copy of a picture. */
export const own = (name: string) => `/api/storage/file/users/u1/images/${name}.png`;

/** A source maker: source `i` on its own site, or (`sites`) spread over that many sites. */
export const sourceOf = (sites = 0) => (i: number, over: Over = {}) => {
    const site = sites ? i % sites : i;
    return {
        url: `https://site${site}.nl/page-${i}`, title: `Result ${i}`, host: `site${site}.nl`, snippet: `Snippet about topic ${i}`,
        date: `2026-11-${String(10 + i).padStart(2, '0')}`, ...over,
    };
};

/** A search maker: `n` sources, the first with a kept picture, as the server stores a search. */
export const searchOf = (source: ReturnType<typeof sourceOf>) => (n: number, over: Over = {}) => ({
    query: 'bikes', mode: 'web', searchedAt: '2026-12-07T10:00:00.000Z',
    sources: Array.from({ length: n }, (_, i) => source(i, i === 0 ? { image: { url: own('a'), width: 640, height: 480 } } : {})),
    ...over,
});

/** A finished answer that holds these searches. */
export const answerWith = (webSearches: unknown[], over: Over = {}) => ({ id: 'a1', role: 'assistant', content: 'An answer.', webSearches, ...over });

/** Two searches of one answer that share a page, for the pure model. */
export const firstCard: WebSearchCard = {
    query: 'e-bike test', mode: 'web', searchedAt: '2026-12-07T09:00:00.000Z',
    sources: [
        { url: 'https://a.nl/1', title: 'Beste e-bikes 2026', host: 'a.nl', site: 'A Magazine', snippet: 'De top tien van dit jaar', date: '2026-12-05', image: { url: own('a'), width: 640, height: 480 } },
        { url: 'https://b.nl/rapport.pdf', title: 'Rapport accu', host: 'b.nl', snippet: 'Accu levensduur', date: '2026-10-01', kind: 'pdf' },
        { url: 'https://a.nl/2', title: 'Fietsen vergeleken', host: 'a.nl', dateText: 'gisteren' },
    ],
    answer: { title: 'E-bike', text: 'Een fiets met hulpmotor', url: 'https://wiki.nl/e' },
};
export const secondCard: WebSearchCard = {
    query: 'e-bike prijs', mode: 'web_fast', searchedAt: '2026-12-07T09:01:00.000Z',
    sources: [
        { url: 'https://a.nl/1', title: 'Beste e-bikes 2026', host: 'a.nl' },
        { url: 'https://c.nl/p', title: 'Prijzen', host: 'c.nl', date: '2025-06-01' },
    ],
};

/** A signed-in member and a network that answers nothing: what every test of the sources starts from. */
export function startSignedIn(): ReturnType<typeof vi.fn> {
    setCurrentUser('u1');
    const fetchSpy = vi.fn(async () => new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchSpy);
    return fetchSpy;
}

export function endSignedIn(): void {
    setCurrentUser(null);
    vi.unstubAllGlobals();
}

/** Claims "open beside the chat" as the chat shell does (with a place beside the chat on screen), and keeps what was asked. */
export function besideTheChat() {
    const opened: unknown[] = [];
    const take = (e: Event) => { e.preventDefault(); opened.push((e as CustomEvent).detail); };
    window.addEventListener(OPEN_FILE_SIDE_EVENT, take);
    const unhost = hostSidePanel();
    return { opened, done: () => { window.removeEventListener(OPEN_FILE_SIDE_EVENT, take); unhost(); } };
}

const noop = () => undefined;

/** The file panel's state with this on screen; nothing it is asked does anything unless `over` says so. */
export const sideFileState = (file: SideFileTarget | null, over: Partial<SideFileState> = {}): SideFileState => ({
    file, selection: null, open: noop, close: noop, dismiss: noop, showVersion: noop,
    setSelection: noop, removeRefs: noop, clearSelection: noop, claimFocus: () => false, sent: noop, opener: () => null, ...over,
});
