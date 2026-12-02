import { useId, useState } from 'react';
import { ChevronRight, Images } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import ImageGallery from './ImageGallery';
import type { GeneratedImage } from './imageGallery';

/**
 * The images an answer put into the file it built: material, not the result. Folded to one line after the file
 * card ("Images used (10)"); opened, the same gallery and viewer as any other images, so each stays reachable and
 * downloadable.
 */
export default function ImagesUsedRow({ images, setLightboxImage }: { images: GeneratedImage[]; setLightboxImage: (src: string) => void }) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const panelId = useId();
    if (images.length === 0) return null;
    return (
        <div className="mt-2" data-testid="images-used">
            <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls={panelId}
                className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)] focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)]">
                <ChevronRight size={12} aria-hidden="true" className={`transition-transform ${open ? 'rotate-90' : ''}`} />
                <Images size={13} aria-hidden="true" />
                {t('chat_gallery.images_used', 'Images used ({count})', { count: images.length })}
            </button>
            <div id={panelId} hidden={!open}>
                {open && <ImageGallery images={images} setLightboxImage={setLightboxImage} />}
            </div>
        </div>
    );
}
