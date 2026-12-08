/**
 * The photos of an answer's web searches: a grid with captions in the full view, and the thumbnails of the strip
 * under the answer. A photo opens on the right, in the file panel, as a picture of the chat does (from the full view
 * with the way back to the sources); where no panel takes it (a surface without one) it opens in the viewer, which
 * steps through every photo.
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
import { openFileBeside, sidePanelHosted, type WebSourcesTarget } from '../sideFile/sideFileEvents';
import { useStoredFileUrl } from '../storedFileScope';
import { photoSite, type WebSearchPhoto } from './webResultsModel';

/** The address a stored picture loads from: the API base before it, and the shared chat named in it. */
export function useOwnPictureSrc(): (url: string) => string {
    const scope = useStoredFileUrl();
    return useCallback((url: string) => scope(a2uiMedia(url)?.src ?? ''), [scope]);
}

const TILE = cx('block overflow-hidden rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] transition-opacity hover:opacity-90', FOCUS_RING);

/**
 * Opens a photo beside the chat, else in the viewer; the viewer to render. `from`: the sources the photo was opened
 * from, so the picture on the right carries the way back to them.
 */
export function usePhotoOpener(photos: readonly WebSearchPhoto[], from?: WebSourcesTarget) {
    const src = useOwnPictureSrc();
    const [at, setAt] = useState<number | null>(null);
    const items = useMemo(() => photos.map((p, index) => ({ img: { url: src(p.url), filename: p.title || photoSite(p) }, src: src(p.url), index })), [photos, src]);
    const open = (index: number) => {
        const photo = photos[index];
        if (!photo) return;
        const beside = sidePanelHosted() && openFileBeside({ name: photo.title || photoSite(photo), picture: src(photo.url), ...(from ? { webSources: from } : {}) });
        if (!beside) setAt(index);
    };
    return { src, open, viewer: <ImageGalleryViewer items={items} at={at} onAt={setAt} /> };
}

export function PhotoButton({ photo, src, onOpen, className }: { photo: WebSearchPhoto; src: string; onOpen: () => void; className: string }) {
    const { t } = useTranslation();
    const [broken, setBroken] = useState(false);
    if (broken) return null;
    const site = photoSite(photo);
    const label = site
        ? t('chat_web_results.open_photo', 'Open photo: {title} ({site})', { title: photo.title, site })
        : t('chat_web_results.open_photo_plain', 'Open photo: {title}', { title: photo.title });
    return (
        <button type="button" onClick={onOpen} aria-label={label} title={photo.title} className={cx(TILE, className)}>
            <img src={src} alt="" loading="lazy" onError={() => setBroken(true)} className="size-full object-cover" />
        </button>
    );
}

function Caption({ photo }: { photo: WebSearchPhoto }) {
    const page = openableUrl(photo.pageUrl);
    const site = photoSite(photo);
    return (
        <figcaption className={cx('mt-1 min-w-0', TEXT_XS)}>
            <span className="block truncate text-[var(--ui-text)]" title={photo.title}>{photo.title}</span>
            {page ? (
                <a href={page} target="_blank" rel="noopener noreferrer" className={cx('block truncate rounded-[var(--ui-radius-sm)] text-[var(--ui-text-muted)] hover:underline', FOCUS_RING)}>{site || page}</a>
            ) : site && <span className="block truncate text-[var(--ui-text-muted)]">{site}</span>}
        </figcaption>
    );
}

/** Every photo with its title and the page it came from. */
export function PhotoGrid({ photos, from }: { photos: readonly WebSearchPhoto[]; from?: WebSourcesTarget }) {
    const { t } = useTranslation();
    const { src, open, viewer } = usePhotoOpener(photos, from);
    return (
        <>
            <ul className="m-0 grid list-none grid-cols-2 gap-3 p-0 @md:grid-cols-3" aria-label={t('chat_web_results.tab_photos', 'Photos')}>
                {photos.map((photo, i) => (
                    <li key={photo.url} className="min-w-0">
                        <figure className="m-0">
                            <PhotoButton photo={photo} src={src(photo.url)} onOpen={() => open(i)} className="aspect-[4/3] w-full" />
                            <Caption photo={photo} />
                        </figure>
                    </li>
                ))}
            </ul>
            {viewer}
        </>
    );
}
