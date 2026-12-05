import { X } from 'lucide-react';
import { useState } from 'react';
import { moduleMediaUrl } from '@/api/queries/modules';
import type { MarketplaceMediaEntry } from '@/api/queries/modules.types';
import { useTranslation } from '@/hooks/useTranslation';
import Modal from '../../shared/Modal';
import { cx, FOCUS_RING } from '@/ui/cx';

interface MediaGalleryProps {
    moduleId: string;
    media?: MarketplaceMediaEntry[] | null;
}

// Screenshot strip for the detail drawer. Media bytes come off the product
// server (marketplace/:id/media/:mediaId proxies the hub), so a plain <img>
// with the session cookie works; broken/unauthorised images are hidden.
export default function MediaGallery({ moduleId, media }: MediaGalleryProps) {
    const { t } = useTranslation();
    const images = (media || []).filter((m: MarketplaceMediaEntry) => m && m.media_id && String(m.content_type || '').startsWith('image/'));
    const [active, setActive] = useState<string | null>(null);   // media_id of the enlarged image
    const [broken, setBroken] = useState<Set<string>>(() => new Set());

    const visible = images.filter((m: MarketplaceMediaEntry) => !broken.has(m.media_id));
    if (visible.length === 0) return null;

    return (
        <>
            <div className="flex gap-2 overflow-x-auto pb-1" data-testid="media-gallery">
                {visible.map((m: MarketplaceMediaEntry) => (
                    <button key={m.media_id} type="button" onClick={() => setActive(m.media_id)} className={cx('shrink-0 rounded-[var(--ui-radius-md)]', FOCUS_RING)}>
                        <img
                            src={moduleMediaUrl(moduleId, m.media_id)}
                            alt=""
                            loading="lazy"
                            className="h-24 rounded-[var(--ui-radius-md)] border border-[var(--ui-border)] object-cover"
                            onError={() => setBroken((s: Set<string>) => new Set(s).add(m.media_id))}
                        />
                    </button>
                ))}
            </div>
            {/* The enlarged shot is a dialog like any other: bare, because the
                screenshot is the surface, but with the trap and the ESC key
                the hand-rolled lightbox never had. */}
            <Modal
                open={!!active}
                onClose={() => setActive(null)}
                variant="bare"
                size="full"
                zIndex={60}
                label={t('modules.details_screenshot', 'Screenshot')}
            >
                <button
                    className="absolute top-4 right-4 p-2 rounded-full bg-black/50 z-10"
                    onClick={() => setActive(null)}
                    aria-label={t('modules.close')}
                >
                    <X className="w-5 h-5 text-white" />
                </button>
                {active && (
                    <div className="flex-1 min-h-0 flex items-center justify-center">
                        <img
                            src={moduleMediaUrl(moduleId, active)}
                            alt=""
                            className="max-w-full max-h-full rounded-xl"
                        />
                    </div>
                )}
            </Modal>
        </>
    );
}
