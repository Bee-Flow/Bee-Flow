/**
 * The slides of a deck the chat built, read from its copy in Documents: the same viewer page the Documents editor
 * and the library cards show (server core/documents/render/deckHtml.js, `mode: 'screen'`), fetched through the
 * document's preview route with the signed-in person's own access. Nothing is rendered twice: the card shows that
 * page in a sandboxed frame and moves it one slide at a time.
 */
import { useEffect, useState } from 'react';
import { fetchDeckViewerHtml } from '@/api/deckPreviewApi';

/** A slide's size at 96 dpi (297 × 167.0625 mm, core/documents/render/deckThemeCss.js DECK_PAGE_MM). */
export const SLIDE_WIDTH = (297 / 25.4) * 96;
export const SLIDE_HEIGHT = (167.0625 / 25.4) * 96;
/** The viewer fits a slide to its frame minus 32 px; a frame this wide leaves the slide at full size. */
export const VIEWER_WIDTH = SLIDE_WIDTH + 32;

/**
 * The viewer page without its desk: the slides edge to edge, one under the other, no counter, no scrollbar,
 * so slide n starts exactly n slide heights down.
 */
const STACKED_CSS = 'html,body{background:transparent!important;overflow:hidden!important;margin:0!important}'
    + '.deck-viewer{padding:0!important;gap:0!important;align-items:flex-start!important}'
    + '.deck-count{display:none!important}.deck-frame{border-radius:0!important;box-shadow:none!important}'
    + '.deck-frame:focus{outline:none!important}';

const FRAME_MARK = 'class="deck-frame"';

/** How many slides the viewer page holds (the cover included). */
export function countSlides(html: string): number {
    return html.split(FRAME_MARK).length - 1;
}

/** The viewer page with the stacked style as the last word in its head. */
function stackedViewerHtml(html: string): string {
    const tag = `<style>${STACKED_CSS}</style>`;
    const at = html.search(/<\/head>/i);
    return at < 0 ? `${tag}${html}` : `${html.slice(0, at)}${tag}${html.slice(at)}`;
}

export type LoadDeckHtml = (documentId: string, signal: AbortSignal) => Promise<string>;

type DeckSlides =
    | { state: 'waiting' }
    | { state: 'ready'; html: string; count: number }
    | { state: 'unavailable' };

/** A few decks kept per loader, so a message scrolled away and back does not ask again. */
const KEPT = 6;
type Kept = Map<string, { html: string; count: number }>;
const keptBy = new WeakMap<LoadDeckHtml, Kept>();

function keptFor(loadHtml: LoadDeckHtml): Kept {
    let kept = keptBy.get(loadHtml);
    if (!kept) { kept = new Map(); keptBy.set(loadHtml, kept); }
    return kept;
}

function keep(kept: Kept, documentId: string, deck: { html: string; count: number }): void {
    kept.delete(documentId);
    kept.set(documentId, deck);
    while (kept.size > KEPT) kept.delete(kept.keys().next().value as string);
}

/**
 * The slides of `documentId`, once `wanted`. A deck that cannot be read (gone, no access, not a deck, no slides)
 * is `unavailable`, and the card falls back to the plain file card without a word.
 */
export function useDeckSlides(documentId: string, wanted: boolean, loadHtml: LoadDeckHtml = fetchDeckViewerHtml): DeckSlides {
    const [slides, setSlides] = useState<DeckSlides>(() => {
        const hit = keptFor(loadHtml).get(documentId);
        return hit ? { state: 'ready', ...hit } : { state: 'waiting' };
    });
    const settled = slides.state !== 'waiting';
    useEffect(() => {
        if (!wanted || settled) return undefined;
        const abort = new AbortController();
        loadHtml(documentId, abort.signal).then((html) => {
            const count = countSlides(html);
            if (abort.signal.aborted) return;
            if (count === 0) { setSlides({ state: 'unavailable' }); return; }
            const deck = { html: stackedViewerHtml(html), count };
            keep(keptFor(loadHtml), documentId, deck);
            setSlides({ state: 'ready', ...deck });
        }, () => {
            if (!abort.signal.aborted) setSlides({ state: 'unavailable' });
        });
        return () => abort.abort();
    }, [documentId, wanted, settled, loadHtml]);
    return slides;
}
