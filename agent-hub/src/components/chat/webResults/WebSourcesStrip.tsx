/**
 * The web sources of an answer, under its text: one compact row, drawn by the chat itself (not by the model) from
 * the answer's `webSearches` (SSE `web_results`, stored with the answer; ./webResultsModel.ts).
 *
 * UNDER the answer, not above it: the answer is what was asked for and starts at the top; the sources are where it
 * came from, next to the other lines that say so ("Based on", the knowledge-base citations). While the answer is
 * written the row is already there below the text, so a search shows what it found at once and nothing above the
 * text moves. Once the answer is finished and links to sources itself, the row shows only those, marked "Cited": the
 * full list beside the chat keeps every source. An answer that cites nothing keeps the row in search order.
 *
 * The row holds a few small tiles (site, title, the picture the search kept of the page) that open the page in a new
 * tab without a referrer, and after it one tile, always in sight, that opens everything (all sources, the filters, the photos) on the right of
 * the chat, where a file or a picture opens (./WebSourcesPanel.tsx); in a chat without a place beside it, in a
 * drawer on the right. A site shows the stored copy of its icon, or a mark drawn from its name, and only the
 * member's own stored files load: nothing is fetched from a third party.
 */
import { useId, useLayoutEffect, useMemo, useState } from 'react';
import { Images, PanelRight } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import { Drawer } from '@/ui/Drawer';
import { cx, FOCUS_RING_INSET, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { openableUrl } from '../a2ui/links';
import { openFileBeside, sidePanelHosted, type WebSourcesTarget } from '../sideFile/sideFileEvents';
import { webSourcesOfMessage, type AnswerWebSources } from './messageSources';
import { PhotoButton, useOwnPictureSrc, usePhotoOpener } from './WebResultsPhotos';
import { SiteMark } from './WebSourceList';
import { countedPhotos, countedSources, WebSourcesView } from './WebSourcesView';
import { mergeSearches, photosOf, type MergedSource, type WebSearchPhoto } from './webResultsModel';
import { citedFirst, citedUrls, rowSources, siteName } from './webSourceFacts';

/** Sources in the row before the rest is behind "All sources". */
const TILES = 5;
/** Photos in the row of an answer that has photos only. */
const THUMBS = 6;
/** A source tile's width and the gap after it, in pixels (w-44 and gap-2 below). */
const TILE_STEP = 176 + 8;

/**
 * How many source tiles fit whole beside the "All sources" tile: a tile cut off at the edge reads as broken, and every
 * source is one click away on the right. Measured on the row's own width, which its parent sets; null until measured
 * (and where nothing is laid out), which shows them all.
 */
function useTilesThatFit() {
    const [row, setRow] = useState<HTMLElement | null>(null);
    const [fit, setFit] = useState<number | null>(null);
    useLayoutEffect(() => {
        if (!row) return undefined;
        const measure = () => {
            const all = row.querySelector<HTMLElement>('[data-testid="web-sources-all"]');
            const room = row.clientWidth - (all ? all.offsetWidth + 8 : 0) + 8;
            setFit(row.clientWidth ? Math.max(1, Math.floor(room / TILE_STEP)) : null);
        };
        measure();
        if (typeof ResizeObserver === 'undefined') return undefined;
        const watch = new ResizeObserver(measure);
        watch.observe(row);
        return () => watch.disconnect();
    }, [row]);
    return { setRow, fit };
}

const TILE = cx(
    'flex h-12 shrink-0 items-center gap-2 rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] px-2 text-left text-[var(--ui-text)] no-underline',
    'transition-colors duration-[var(--ui-motion-fast)] hover:bg-[var(--ui-bg-subtle)]',
    FOCUS_RING_INSET,
);

function TileLead({ source }: { source: MergedSource }) {
    const src = useOwnPictureSrc();
    const [broken, setBroken] = useState(false);
    if (!source.image || broken) return <SiteMark host={source.host} icon={source.icon} size="md" />;
    return (
        <img src={src(source.image.url)} alt="" loading="lazy" onError={() => setBroken(true)}
            className="size-8 shrink-0 rounded-[var(--ui-radius-sm)] border border-[var(--ui-border)] object-cover" />
    );
}

function SourceTile({ source, cited, newTabHint }: { source: MergedSource; cited: boolean; newTabHint: string }) {
    const { t } = useTranslation();
    const href = openableUrl(source.url);
    const body = (
        <>
            <TileLead source={source} />
            <span className="flex min-w-0 flex-1 flex-col">
                <span className={cx('flex min-w-0 items-center gap-1 text-[var(--ui-text-muted)]', TEXT_XS)}>
                    <span className="min-w-0 truncate">{siteName(source)}</span>
                    {cited && <span className="shrink-0 font-medium">· {t('chat_web_results.cited', 'Cited')}</span>}
                </span>
                <span className={cx('truncate font-medium', TEXT_SM)}>{source.title}</span>
            </span>
        </>
    );
    return (
        <li className="shrink-0" data-cited={cited ? '' : undefined}>
            {href
                ? <a href={href} target="_blank" rel="noopener noreferrer" aria-describedby={newTabHint} title={source.title} className={cx(TILE, 'w-44')}>{body}</a>
                : <span className={cx(TILE, 'w-44')}>{body}</span>}
        </li>
    );
}

/**
 * The tile that opens everything on the right: "All sources" over the counts, or "All photos" for photos alone. It
 * stands after the row, not in it, so it stays in sight however far the row scrolls.
 */
function AllTile({ sources, photos, onOpen, t }: { sources: number; photos: number; onOpen: () => void; t: TranslateFn }) {
    const Icon = sources ? PanelRight : Images;
    const counts = [sources ? countedSources(t, sources) : '', photos ? countedPhotos(t, photos) : ''].filter(Boolean).join(' · ');
    return (
        <button type="button" onClick={onOpen} className={cx(TILE, 'pr-3')} data-testid="web-sources-all">
            <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center text-[var(--ui-text-muted)]"><Icon className="size-4" /></span>
            <span className="flex flex-col whitespace-nowrap">
                <span className={cx('font-medium', TEXT_SM)}>{sources ? t('chat_web_results.all_sources', 'All sources') : t('chat_web_results.all_photos', 'All photos')}</span>
                <span className={cx('text-[var(--ui-text-muted)]', TEXT_XS)}>{counts}</span>
            </span>
        </button>
    );
}

/** One row that scrolls sideways (a swipe, the Tab key, or Shift and the wheel) under no scrollbar of its own. */
const ROW = 'flex min-w-0 list-none gap-2 overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden';

/** The photos of an answer that searched for pictures only: thumbnails that open the picture on the right. */
function PhotoRow({ photos, from }: { photos: readonly WebSearchPhoto[]; from: WebSourcesTarget }) {
    const { src, open, viewer } = usePhotoOpener(photos, from);
    return (
        <>
            {/* Room around the thumbnails for their focus ring, which a scrolling row would cut off. */}
            <ul className={cx(ROW, '-m-1 p-1')}>
                {photos.slice(0, THUMBS).map((photo, i) => (
                    <li key={photo.url} className="shrink-0"><PhotoButton photo={photo} src={src(photo.url)} onOpen={() => open(i)} className="size-12" /></li>
                ))}
            </ul>
            {viewer}
        </>
    );
}

/** Whether the full view has more than the row: hidden sources, snippets worth a look, or photos. */
function hasMore(sources: number, photos: number): boolean {
    return sources > 1 || (sources === 0 ? photos > 1 : photos > 0);
}

/** Everything of these sources on the right: what the panel beside the chat is asked to show, and the drawer in its place. */
function useAllSources(found: AnswerWebSources, title: string) {
    const [drawer, setDrawer] = useState(false);
    const target: WebSourcesTarget = useMemo(() => ({ key: found.key, title, searches: found.cards, answer: found.answer }), [found, title]);
    const open = () => {
        // Beside the chat where the chat has a place there; else the same view in a drawer on the right.
        if (sidePanelHosted() && openFileBeside({ name: title, webSources: target })) return;
        setDrawer(true);
    };
    return { target, open, drawer, close: () => setDrawer(false) };
}

/** `allowed`: false where sources may not be shown (a public embed); nothing is drawn then. */
export default function WebSourcesStrip({ msg, allowed = true }: { msg: unknown; allowed?: boolean }) {
    const { t } = useTranslation();
    const newTabHint = useId();
    const { setRow, fit } = useTilesThatFit();
    const found = useMemo(() => webSourcesOfMessage(msg), [msg]);
    const photos = useMemo(() => photosOf(found.cards), [found.cards]);
    const { sources, cited, row } = useMemo(() => {
        const merged = mergeSearches(found.cards);
        const links = citedUrls(merged, found.answer);
        const ordered = citedFirst(merged, links);
        return { sources: ordered, cited: links, row: rowSources(ordered, links, TILES) };
    }, [found]);
    const title = sources.length ? t('chat_web_results.tab_sources', 'Sources') : t('chat_web_results.tab_photos', 'Photos');
    const all = useAllSources(found, title);
    if (!allowed || (!sources.length && !photos.length)) return null;
    return (
        <section ref={setRow} aria-label={title} data-testid="web-sources-strip" className="mt-3 flex min-w-0 items-center gap-2">
            <span id={newTabHint} hidden>{t('chat_web_results.opens_new_tab', '(opens in a new tab)')}</span>
            {sources.length > 0
                ? <ul className={cx(ROW, 'm-0 p-0')}>{row.slice(0, fit ?? row.length).map((s) => <SourceTile key={s.url} source={s} cited={cited.includes(s.url)} newTabHint={newTabHint} />)}</ul>
                : <PhotoRow photos={photos} from={all.target} />}
            {hasMore(sources.length, photos.length) && <AllTile sources={sources.length} photos={photos.length} onOpen={all.open} t={t} />}
            <Drawer open={all.drawer} onClose={all.close} title={title} size="wide" backLabel={t('chat_file_panel.back_to_chat', 'Back to the chat')}>
                {all.drawer && <WebSourcesView cards={found.cards} answer={found.answer} />}
            </Drawer>
        </section>
    );
}
