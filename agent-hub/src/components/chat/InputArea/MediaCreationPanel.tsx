/**
 * MediaCreationPanel — the "🎨 Create image, music, video" flyout, and the
 * settings panels behind it (music, ElevenLabs, video).
 *
 * Images have no row here: a member just asks for a picture in the chat, and
 * the AI picks the model, the shape and how many, within what the organisation
 * allows (server/core/tools/imageGenTool.js). What is left of the image limit
 * shows under each generated image.
 *
 * One row in the composer's "+" menu opens this; the row is gated there, and
 * each generator inside is gated again by the flag the composer passes down —
 * an org that has switched off video generation, or (for music and video) no
 * Google key, must not see the entry at all. Nothing here switches a generator
 * off: there is no hidden right-click toggle.
 *
 * Which panel is OPEN is local to this panel. The one piece of state that
 * stays with the composer is whether the flyout itself is open, because the
 * menu row and this panel must agree about that — hence `open` /
 * `onOpenChange` rather than a second copy of the truth.
 *
 * `enabled` is a prop rather than a conditional mount on the caller's side so
 * that an org flag arriving late does not throw away a panel the user had
 * already opened.
 */
import React, { useEffect, useRef, useState } from 'react';

import useTranslation from '@/hooks/useTranslation';
import ElevenLabsSettings from '../ElevenLabsSettings';
import MusicGenSettings from '../MusicGenSettings';
import VideoGenSettings from '../VideoGenSettings';

interface MediaCreationPanelProps {
    enabled: boolean;
    open: boolean;
    onOpenChange: React.Dispatch<React.SetStateAction<boolean>>;
    showMusicGen: boolean;
    showElevenLabs: boolean;
    showVideoGen: boolean;
}

const ROW = 'w-full flex items-center gap-2.5 px-3 py-2 rounded-lg hover:bg-[var(--bg-tertiary)] transition-colors text-sm text-left';

const MediaCreationPanel = ({
    enabled,
    open,
    onOpenChange,
    showMusicGen,
    showElevenLabs,
    showVideoGen,
}: MediaCreationPanelProps) => {
    const { t } = useTranslation();
    const [musicGenOpen, setMusicGenOpen] = useState(false);
    const [elevenLabsOpen, setElevenLabsOpen] = useState(false);
    const [videoGenOpen, setVideoGenOpen] = useState(false);
    const musicGenBtnRef = useRef<HTMLButtonElement>(null);
    const elevenLabsBtnRef = useRef<HTMLButtonElement>(null);
    const videoGenBtnRef = useRef<HTMLButtonElement>(null);
    const mediaMenuRef = useRef<HTMLDivElement>(null);

    // Close media menu on click outside
    useEffect(() => {
        if (!open) return;
        const handler = (e: MouseEvent) => {
            if (mediaMenuRef.current?.contains(e.target as Node | null)) return;
            onOpenChange(false);
        };
        document.addEventListener('mousedown', handler);
        return () => document.removeEventListener('mousedown', handler);
    }, [open, onOpenChange]);

    if (!enabled) return null;

    return (
        <div className="relative">
            {open && (
                <div
                    ref={mediaMenuRef}
                    data-solid-popover
                    className="absolute bottom-full left-0 mb-2 bg-[var(--bg-secondary)] border border-[var(--border-default)] rounded-xl shadow-xl p-1.5 min-w-[180px] z-50"
                >
                    {showMusicGen && (
                        <button ref={musicGenBtnRef} onClick={() => { onOpenChange(false); setMusicGenOpen(true); }} className={ROW}>
                            <span className="text-base">🎹</span>
                            <span className="text-[var(--text-primary)]">{t('chat.composer.media_music', 'Music Generation')}</span>
                        </button>
                    )}
                    {showElevenLabs && (
                        <button ref={elevenLabsBtnRef} onClick={() => { onOpenChange(false); setElevenLabsOpen(true); }} className={ROW}>
                            <span className="text-base">🎵</span>
                            <span className="text-[var(--text-primary)]">ElevenLabs</span>
                        </button>
                    )}
                    {showVideoGen && (
                        <button ref={videoGenBtnRef} onClick={() => { onOpenChange(false); setVideoGenOpen(true); }} className={ROW}>
                            <span className="text-base">🎬</span>
                            <span className="text-[var(--text-primary)]">{t('chat.composer.media_video', 'Video Generation')}</span>
                        </button>
                    )}
                </div>
            )}
            <MusicGenSettings
                isOpen={musicGenOpen}
                onClose={() => setMusicGenOpen(false)}
                anchorRef={musicGenBtnRef}
            />
            <ElevenLabsSettings
                isOpen={elevenLabsOpen}
                onClose={() => setElevenLabsOpen(false)}
                anchorRef={elevenLabsBtnRef}
            />
            <VideoGenSettings
                isOpen={videoGenOpen}
                onClose={() => setVideoGenOpen(false)}
                anchorRef={videoGenBtnRef}
            />
        </div>
    );
};

export default MediaCreationPanel;
