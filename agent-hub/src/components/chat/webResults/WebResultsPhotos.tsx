/**
 * The photos of the web results card: a row of thumbnails in the compact card, a grid with captions in the Photos
 * view. A photo opens on the right, in the file panel, as a picture of the chat does; where no file panel takes it
 * (a surface without one) it opens in the viewer, which steps through every photo of the card.
 *
 * Only the member's own stored copies load (webResultsModel.ts drops any other address), through the API base and
 * named for the shared chat on screen (../storedFileScope.ts).
 */
import { useCallback, useMemo, useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { cx, FOCUS_RING, TEXT_XS } from '@/ui/cx';
import { a2uiMedia } from '../a2ui/media';
import { openableUrl } from '../a2ui/links';
import ImageGalleryViewer from '../MessageItem/ImageGalleryViewer';
import { openFileBeside } from '../sideFile/sideFileEvents';
import { useStoredFileUrl } from '../storedFileScope';
import type { WebSearchPhoto } from './webResultsModel';

/** The address a stored picture loads from: the API base before it, and the shared chat named in it. */
export function useOwnPictureSrc(): (url: string) => string {
    const scope = useStoredFileUrl();
    return useCallback((url: string) => scope(a2uiMedia(url)?.src ?? ''), [scope]);
}

const STRIP = 6;
const TILE = cx('block overflow-hidden rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] transition-opacity hover:opacity-90', FOCUS_RING);

function siteOf(photo: WebSearchPhoto): string {
    if (photo.host || !photo.pageUrl) return photo.host ?? '';
    try {
        const host = new URL(photo.pageUrl).hostname;
        return host.startsWith('www.') ? host.slice(4) : host;
    } catch {
        return '';
    }
}

/** Opens a photo beside the chat, else in the viewer; the viewer to render. */
function usePhotoOpener(photos: readonly WebSearchPhoto[]) {
    const src = useOwnPictureSrc();
    const [at, setAt] = useState<number | null>(null);
    const items = useMemo(() => photos.map((p, index) => ({ img: { url: src(p.url), filename: p.title || siteOf(p) }, src: src(p.url), index })), [photos, src]);
    const open = (index: number) => {
        const photo = photos[index];
        if (!photo) return;
        if (!openFileBeside({ name: photo.title || siteOf(photo), picture: src(photo.url) })) setAt(index);
    };
    return { src, open, viewer: <ImageGalleryViewer items={items} at={at} onAt={setAt} /> };
}

function PhotoButton({ photo, src, onOpen, className }: { photo: WebSearchPhoto; src: string; onOpen: () => void; className: string }) {
    const { t } = useTranslation();
    const [broken, setBroken] = useState(false);
    if (broken) return null;
    const site = siteOf(photo);
    const label = site
        ? t('chat_web_results.open_photo', 'Open photo: {title} ({site})', { title: photo.title, site })
        : t('chat_web_results.open_photo_plain', 'Open photo: {title}', { title: photo.title });
    return (
        <button type="button" onClick={onOpen} aria-label={label} title={photo.title} className={cx(TILE, className)}>
            <img src={src} alt={photo.title} loading="lazy" onError={() => setBroken(true)} className="size-full object-cover" />
        </button>
    );
}

/** One row of thumbnails, for the compact card. */
export function PhotoStrip({ photos }: { photos: readonly WebSearchPhoto[] }) {
    const { src, open, viewer } = usePhotoOpener(photos);
    if (!photos.length) return null;
    return (
        <>
            <div className="flex gap-2 overflow-x-auto py-1" data-testid="web-results-strip">
                {photos.slice(0, STRIP).map((photo, i) => (
                    <PhotoButton key={photo.url} photo={photo} src={src(photo.url)} onOpen={() => open(i)} className="size-12 shrink-0" />
                ))}
            </div>
            {viewer}
        </>
    );
}

export const STRIP_SIZE = STRIP;

function Caption({ photo }: { photo: WebSearchPhoto }) {
    const page = openableUrl(photo.pageUrl);
    const site = siteOf(photo);
    return (
        <figcaption className={cx('mt-1 min-w-0', TEXT_XS)}>
            <span className="block truncate text-[var(--ui-text)]" title={photo.title}>{photo.title}</span>
            {page ? (
                <a href={page} target="_blank" rel="noopener noreferrer" className={cx('block truncate text-[var(--ui-text-muted)] hover:underline', FOCUS_RING)}>{site || page}</a>
            ) : site && <span className="block truncate text-[var(--ui-text-muted)]">{site}</span>}
        </figcaption>
    );
}

/** Every photo with its title and the page it came from, for the Photos view. */
export function PhotoGrid({ photos }: { photos: readonly WebSearchPhoto[] }) {
    const { t } = useTranslation();
    const { src, open, viewer } = usePhotoOpener(photos);
    return (
        <>
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3" aria-label={t('chat_web_results.tab_photos', 'Photos')}>
                {photos.map((photo, i) => (
                    <li key={photo.url}>
                        <figure className="m-0">
                            <PhotoButton photo={photo} src={src(photo.url)} onOpen={() => open(i)} className="aspect-[4/3] w-full [&_img]:object-contain" />
                            <Caption photo={photo} />
                        </figure>
                    </li>
                ))}
            </ul>
            {viewer}
        </>
    );
}
