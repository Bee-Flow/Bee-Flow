import useNow from '@/hooks/useNow';
import AudioPlayerInline from './AudioPlayer';
import { resolveUrl } from './messageItemHelpers';
import { useStoredFileUrl } from '../storedFileScope';
import useTranslation from '@/hooks/useTranslation';
import ImageGallery from './ImageGallery';
import type { GeneratedImage, ImagesLeft } from './imageGallery';
import type { ChatMessage } from './messageTypes';

/** One sentence per window, so a language can word "today" and "this week" its own way. */
const LEFT_LINES: Record<string, { key: string; en: string }> = {
    hour: { key: 'image_gen.left_hour', en: '{left} of {limit} images left this hour' },
    day: { key: 'image_gen.left_day', en: '{left} of {limit} images left today' },
    week: { key: 'image_gen.left_week', en: '{left} of {limit} images left this week' },
    month: { key: 'image_gen.left_month', en: '{left} of {limit} images left this month' },
};

/** What is left of the image limit, from the last image that says so (only live: a reload shows none). */
function imagesLeftOf(images: GeneratedImage[]): ImagesLeft | null {
    for (let i = images.length - 1; i >= 0; i--) {
        const r = images[i]?.remaining;
        if (r && typeof r.left === 'number' && typeof r.limit === 'number' && typeof r.window === 'string' && Object.hasOwn(LEFT_LINES, r.window)) return r;
    }
    return null;
}
interface GeneratedAudioFile { url?: string; data?: string; mimeType?: string; source?: string }
interface GeneratedVideoFile { url?: string }

/**
 * The generated-media strips rendered underneath an assistant message's text:
 * images, audio (premium player with album art) and video. Lifted verbatim out
 * of MessageItem/index.jsx — the callers still own the `!isUser && …` gates.
 */

// AI Generated Images — rendered after text (skip if album art for audio)
/** The images of an answer (`images`: the ones to show here, all of them when left out) and what is left of the limit. */
export const GeneratedImages = ({ msg, images, setLightboxImage }: { msg: ChatMessage; images?: GeneratedImage[]; setLightboxImage: (img: string) => void }) => {
    const { t } = useTranslation();
    const left = imagesLeftOf(msg.images as GeneratedImage[]);
    const line = left ? LEFT_LINES[String(left.window)] : null;
    return (
    <>
    <ImageGallery images={images ?? (msg.images as GeneratedImage[])} setLightboxImage={setLightboxImage} />
    {left && line && (
        <p className="mt-1 text-[11px] text-[var(--text-muted)]">{t(line.key, line.en, { left: left.left, limit: left.limit })}</p>
    )}
    </>
    );
};

// AI Generated Audio — Premium Player with Album Art
export const GeneratedAudio = ({ msg }: { msg: ChatMessage }) => {
    const { t } = useTranslation();
    const scoped = useStoredFileUrl();
    // Use first image in the message as album art (generated in parallel)
    const albumArt = msg.images && msg.images.length > 0
        ? (scoped(resolveUrl((msg.images as GeneratedImage[])[0].url)) || `data:${(msg.images as GeneratedImage[])[0].mimeType};base64,${(msg.images as GeneratedImage[])[0].data}`)
        : null;
    // Brand names: those do not translate, and that is the reason they stand here as plain strings instead of
    // behind a key.
    const sourceLabel: Record<string, string> = {
        'elevenlabs_music': 'ElevenLabs Music',
        'elevenlabs_tts': 'ElevenLabs TTS',
        'elevenlabs_sfx': 'ElevenLabs SFX',
    };
    return (
        <div className="mt-3 flex flex-col gap-2">
            {(msg.audioFiles as GeneratedAudioFile[]).map((audio: GeneratedAudioFile, i: number) => {
                const audioSrc = scoped(resolveUrl(audio.url)) || (audio.data ? `data:${audio.mimeType};base64,${audio.data}` : null);
                if (!audioSrc) return null;
                return (
                    <AudioPlayerInline
                        key={i}
                        src={audioSrc}
                        albumArt={albumArt}
                        title={t(
                            audio.source?.includes('tts') ? 'chat.media.audio_speech'
                                : audio.source?.includes('sfx') ? 'chat.media.audio_sfx'
                                    : 'chat.media.audio_music',
                            audio.source?.includes('tts') ? 'AI Generated Speech'
                                : audio.source?.includes('sfx') ? 'AI Generated Sound Effect'
                                    : 'AI Generated Music',
                        )}
                        subtitle={sourceLabel[audio.source as string] || 'ElevenLabs'}
                    />
                );
            })}
        </div>
    );
};

// AI Generated Videos — Modern Player
export const GeneratedVideos = ({ msg }: { msg: ChatMessage }) => {
    const { t } = useTranslation();
    const scoped = useStoredFileUrl();
    const stamp = useNow(60_000);
    return (
    <div className="mt-3 flex flex-col gap-2">
        {(msg.videoFiles as GeneratedVideoFile[]).map((vid: GeneratedVideoFile, i: number) => (
            <div key={i} className="rounded-2xl overflow-hidden max-w-lg shadow-xl [background:linear-gradient(135deg,#1a1a2e_0%,#16213e_50%,#0f3460_100%)] [border:1px_solid_rgba(255,255,255,0.08)]">
                <div className="flex items-center gap-2 px-4 pt-3 pb-2">
                    <div className="w-8 h-8 rounded-lg flex items-center justify-center text-sm [background:linear-gradient(135deg,#7c3aed,#4f46e5)] [box-shadow:0_4px_15px_rgba(124,58,237,0.3)]">
                        🎬
                    </div>
                    <div>
                        <div className="text-sm font-semibold text-white">{t('chat.media.video_title', 'AI Generated Video')}</div>
                        <div className="text-[10px] text-gray-400">Veo 3.1</div>
                    </div>
                </div>
                <div className="px-3 pb-2">
                    <video
                        controls
                        className="w-full rounded-xl max-h-[400px] [background:#000] [box-shadow:0_8px_32px_rgba(0,0,0,0.4)]"
                        src={scoped(resolveUrl(vid.url))}
                    />
                </div>
                <div className="px-4 pb-3 flex justify-end">
                    <a href={scoped(resolveUrl(vid.url))} download={`ai-video-${stamp}.mp4`}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-medium transition-all duration-200 [color:#7c3aed]! [background:rgba(124,58,237,0.1)] [border:1px_solid_rgba(124,58,237,0.2)]"
                        onMouseEnter={(e: React.MouseEvent<HTMLAnchorElement>) => { e.currentTarget.style.background = 'rgba(124,58,237,0.2)'; }}
                        onMouseLeave={(e: React.MouseEvent<HTMLAnchorElement>) => { e.currentTarget.style.background = 'rgba(124,58,237,0.1)'; }}>
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>
                        {t('chat.media.download_mp4', 'Download MP4')}
                    </a>
                </div>
            </div>
        ))}
    </div>
    );
};


