import { useEffect } from 'react';
import { ChevronLeft, ChevronRight, Download, X } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import Modal from '../../shared/Modal';
import { imageDownloadName, type GeneratedImage } from './imageGallery';

interface Shown { img: GeneratedImage; src: string; index: number }

interface ImageGalleryViewerProps {
    items: Shown[];
    /** The position in `items` on screen, or null when the viewer is closed. */
    at: number | null;
    onAt: (at: number | null) => void;
}

const ROUND_BUTTON = 'flex items-center justify-center rounded-lg text-white bg-black/60 backdrop-blur-sm hover:bg-black/80 transition-colors focus-visible:outline-2 focus-visible:outline-white';

/**
 * One image of an answer at a time, large: its name, "3 / 10", a download of that image, and previous/next
 * through every image of the answer (buttons, and the arrow keys). Escape and the scrim close it; the shared
 * Modal traps the focus and gives it back to the tile that opened it.
 */
export default function ImageGalleryViewer({ items, at, onAt }: ImageGalleryViewerProps) {
    const { t } = useTranslation();
    const count = items.length;
    const open = at !== null && count > 0;
    const step = (delta: number) => { if (at !== null) onAt((at + delta + count) % count); };

    useEffect(() => {
        if (!open) return undefined;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'ArrowRight') { e.preventDefault(); onAt(((at as number) + 1) % count); }
            else if (e.key === 'ArrowLeft') { e.preventDefault(); onAt(((at as number) - 1 + count) % count); }
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [open, at, count, onAt]);

    if (!open) return null;
    const current = items[at as number];
    const name = imageDownloadName(current.img, current.index);
    const close = () => onAt(null);
    return (
        <Modal open onClose={close} variant="bare" size="auto" zIndex={9999} label={name} className="max-w-[92vw]">
            <div className="flex flex-col items-center gap-2">
                {/* A dark band under the caption, so it reads on whatever lies behind the scrim. */}
                <div className="flex w-full items-center gap-2 rounded-lg bg-black/70 px-3 py-1.5 text-white">
                    <span className="min-w-0 flex-1 truncate text-sm font-medium" title={name}>{name}</span>
                    <span className="text-xs tabular-nums opacity-80">{`${(at as number) + 1} / ${count}`}</span>
                    <a href={current.src} download={name} className={`${ROUND_BUTTON} gap-1.5 px-3 py-1.5 text-xs font-medium`}>
                        <Download size={13} aria-hidden="true" />
                        {t('chat.download', 'Download')}
                    </a>
                    <button type="button" onClick={close} aria-label={t('chat.msg.lightbox_close', 'Close image')} className={`${ROUND_BUTTON} size-8`}>
                        <X size={16} aria-hidden="true" />
                    </button>
                </div>
                <div className="relative flex items-center">
                    {count > 1 && (
                        <button type="button" onClick={() => step(-1)} aria-label={t('chat_gallery.previous_image', 'Previous image')}
                            className={`${ROUND_BUTTON} absolute left-2 size-10`}>
                            <ChevronLeft size={20} aria-hidden="true" />
                        </button>
                    )}
                    <img src={current.src} alt={name} className="max-h-[80vh] max-w-full rounded-xl bg-[var(--ui-bg-subtle)] object-contain shadow-2xl" />
                    {count > 1 && (
                        <button type="button" onClick={() => step(1)} aria-label={t('chat_gallery.next_image', 'Next image')}
                            className={`${ROUND_BUTTON} absolute right-2 size-10`}>
                            <ChevronRight size={20} aria-hidden="true" />
                        </button>
                    )}
                </div>
            </div>
        </Modal>
    );
}
