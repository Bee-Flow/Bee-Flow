/**
 * The web sources of one answer, as the strip under it and the panel beside the chat both read them: the cards the
 * searches of the turn stored (`webSearches`), the answer's own text (for which sources it links to), and, once the
 * answer is finished, the pages the turn read by their address that no search listed. Those come last, as sources
 * without a search, so everything from the web behind an answer is in one place.
 */
import { messageContentToText } from '@/utils/messageShape';
import { hostOf } from '../MessageItem/activityModel';
import { messageWebSources } from '../MessageItem/activitySteps';
import { readWebSearches, searchesKey, type WebSearchCard, type WebSearchSource } from './webResultsModel';
import { pageAddress } from './webSourceFacts';

export interface AnswerWebSources {
    /** Which answer's sources these are (webResultsModel.ts searchesKey); '' when the answer has none. */
    key: string;
    cards: WebSearchCard[];
    /** The answer's text and the addresses its cards link to, once it is finished; '' while it is written: what it cites is settled then. */
    answer: string;
}

type StepsMessage = NonNullable<Parameters<typeof messageWebSources>[0]>;
type AnswerMessage = StepsMessage & { webSearches?: unknown; content?: Parameters<typeof messageContentToText>[0]; isStreaming?: boolean; a2ui?: unknown };

/** The most values of an answer's cards that are looked at for addresses. */
const CARD_VALUES = 5000;

/**
 * The web addresses the cards of an answer link to (a list card's items, a card's sources): a source a card links
 * to is cited by the answer just as one its text links to.
 */
export function cardAddresses(cards: unknown): string[] {
    const found: string[] = [];
    const queue: unknown[] = [cards];
    for (let seen = 0; queue.length && seen < CARD_VALUES; seen += 1) {
        const value = queue.pop();
        if (typeof value === 'string') {
            if (value.startsWith('https://') || value.startsWith('http://')) found.push(value);
        } else if (value && typeof value === 'object') {
            queue.push(...(Array.isArray(value) ? value : Object.values(value)));
        }
    }
    return found;
}

/** The pages the turn's steps opened that no search card lists, as one card without a search. */
function pagesRead(msg: AnswerMessage, cards: readonly WebSearchCard[], answer: string): WebSearchCard | null {
    const known = new Set(cards.flatMap((c) => c.sources.map((s) => pageAddress(s.url))));
    const { cited, others } = messageWebSources(msg, answer);
    const sources: WebSearchSource[] = [];
    for (const page of [...cited, ...others]) {
        const address = pageAddress(page.url);
        if (known.has(address)) continue;
        known.add(address);
        const host = hostOf(page.url);
        sources.push({ url: page.url, title: page.title || host, host });
    }
    return sources.length ? { query: '', mode: 'web', searchedAt: '', sources } : null;
}

export function webSourcesOfMessage(message: unknown): AnswerWebSources {
    const msg = (message ?? {}) as AnswerMessage;
    const cards = readWebSearches(msg.webSearches);
    const key = searchesKey(cards);
    if (!cards.length || msg.isStreaming) return { key, cards, answer: '' };
    // What the answer cites: the links of its text and those of its cards.
    const answer = [messageContentToText(msg.content), ...cardAddresses(msg.a2ui)].join('\n');
    const read = pagesRead(msg, cards, answer);
    // The pages go through the same strict reader as a stored card: only a web address with a title is a source.
    return { key, cards: read ? [...cards, ...readWebSearches([read])] : cards, answer };
}

/** The answer in `messages` that holds these searches, or null. */
export function findWebSources(messages: readonly unknown[], key: string): AnswerWebSources | null {
    if (!key) return null;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
        const raw = (messages[i] as { webSearches?: unknown } | null)?.webSearches;
        if (!Array.isArray(raw) || !raw.length) continue;
        const found = webSourcesOfMessage(messages[i]);
        if (found.key === key) return found;
    }
    return null;
}
