import { useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { useStoredFileUrl } from '../storedFileScope';
import ImageGalleryViewer from './ImageGalleryViewer';
import { drawableImages, galleryLayout, imageDownloadName, type GeneratedImage } from './imageGallery';

interface ImageGalleryProps {
    images: GeneratedImage[];
    /** The one image of an answer opens in the chat's own lightbox, as it always did. */
    setLightboxImage: (src: string) => void;
}

const TILE = 'relative overflow-hidden rounded-xl border border-[var(--border-subtle)] [background:var(--bg-tertiary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent-primary)]';

/** The single image of an answer: as large as it reads well, with a download on hover. */
function SingleImage({ img, src, index, setLightboxImage }: { img: GeneratedImage; src: string; index: number; setLightboxImage: (src: string) => void }) {
    const { t } = useTranslation();
    return (
        <div className="mt-3 relative rounded-xl overflow-hidden border border-[var(--border-subtle)] shadow-lg group/img max-w-md">
            <button type="button" onClick={() => setLightboxImage(src)} className="block w-full cursor-zoom-in">
                <img
                    src={src}
                    alt={img.filename || t('chat.media.image_alt', 'AI generated image')}
                    className="w-full h-auto object-contain hover:opacity-95 transition-opacity [background:var(--bg-tertiary)] max-h-[400px]"
                />
            </button>
            <div className="absolute bottom-2 right-2 opacity-0 group-hover/img:opacity-100 focus-within:opacity-100 transition-opacity">
                <a
                    href={src}
                    download={imageDownloadName(img, index)}
                    className="flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-medium text-white bg-black/60 backdrop-blur-sm hover:bg-black/80 transition-colors"
                >
                    ⬇ {t('chat.download', 'Download')}
                </a>
            </div>
        </div>
    );
}

/**
 * The images of one answer (imageGallery.ts says how many tiles of what size). Every tile is a button that opens
 * the viewer, which steps through ALL images of the answer, the ones behind "+N" included.
 */
export default function ImageGallery({ images, setLightboxImage }: ImageGalleryProps) {
    const { t } = useTranslation();
    const [at, setAt] = useState<number | null>(null);
    const scoped = useStoredFileUrl();
    const items = drawableImages(images).map((item) => ({ ...item, src: scoped(item.src) }));
    if (items.length === 0) return null;
    const layout = galleryLayout(items.length);
    if (layout.mode === 'single') return <SingleImage {...items[0]} setLightboxImage={setLightboxImage} />;

    const strip = layout.mode === 'strip';
    const tiles = strip ? items.slice(0, layout.shown) : items;
    const grid = layout.mode === 'grid' && layout.columns === 3 ? 'grid-cols-3 max-w-lg' : 'grid-cols-2 max-w-md';
    return (
        <div className="mt-3" data-testid="image-gallery" data-layout={layout.mode}>
            {strip && <div className="mb-1.5 text-[11px] text-[var(--text-secondary)]">{t('chat_gallery.image_count', '{count} images', { count: items.length })}</div>}
            <div className={strip ? 'flex flex-wrap gap-1.5' : `grid gap-2 ${grid}`}>
                {tiles.map(({ img, src, index }, i) => {
                    const name = imageDownloadName(img, index);
                    return (
                        <button key={index} type="button" onClick={() => setAt(i)} aria-label={t('chat_gallery.open_image', 'Open {name}', { name })}
                            className={`${TILE} ${strip ? 'size-20' : 'aspect-[4/3] w-full'} cursor-zoom-in`}>
                            <img src={src} alt={name} loading="lazy" className="size-full object-cover transition-opacity hover:opacity-90" />
                        </button>
                    );
                })}
                {strip && layout.more > 0 && (
                    <button type="button" onClick={() => setAt(layout.shown)} aria-label={t('chat_gallery.show_all', 'Show all {count} images', { count: items.length })}
                        className={`${TILE} size-20 flex items-center justify-center text-sm font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)]`}>
                        +{layout.more}
                    </button>
                )}
            </div>
            <ImageGalleryViewer items={items} at={at} onAt={setAt} />
        </div>
    );
}
