import useNow from '@/hooks/useNow';
import AudioPlayerInline from './AudioPlayer';
import { resolveUrl } from './messageItemHelpers';
import { openLibraryDocument } from './openLibraryDocument';
import { chatFileDownloadPath } from './chatFileDownload';
import useTranslation from '@/hooks/useTranslation';
import type { ChatMessage } from './messageTypes';

interface ImagesLeft { window?: string; limit?: number; left?: number }
const IMAGE_EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
interface GeneratedImage { url?: string; data?: string; mimeType?: string; filename?: string; remaining?: ImagesLeft | null }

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
interface GeneratedFile {
    kind?: string;
    name?: string;
    url?: string;
    webUrl?: string;
    documentId?: string;
    builtVersion?: string;
    slideCount?: number;
    size?: number;
    path?: string;
}

/**
 * The generated-media strips rendered underneath an assistant message's text:
 * images, audio (premium player with album art) and video. Lifted verbatim out
 * of MessageItem/index.jsx — the callers still own the `!isUser && …` gates.
 */

// AI Generated Images — rendered after text (skip if album art for audio)
export const GeneratedImages = ({ msg, setLightboxImage }: { msg: ChatMessage; setLightboxImage: (img: string) => void }) => {
    const { t } = useTranslation();
    const left = imagesLeftOf(msg.images as GeneratedImage[]);
    const line = left ? LEFT_LINES[String(left.window)] : null;
    return (
    <>
    <div className="mt-3 flex flex-wrap gap-2">
        {(msg.images as GeneratedImage[]).map((img: GeneratedImage, i: number) => {
            const imgSrc = resolveUrl(img.url) || (img.data ? `data:${img.mimeType};base64,${img.data}` : null);
            if (!imgSrc) return null;
            return (
            <div key={i} className="relative rounded-xl overflow-hidden border border-[var(--border-subtle)] shadow-lg group/img max-w-md">
                <img
                    src={imgSrc}
                    alt={img.filename || t('chat.media.image_alt', 'AI generated image')}
                    className="w-full h-auto object-contain cursor-pointer hover:opacity-95 transition-opacity [background:var(--bg-tertiary)] max-h-[400px]"
                    onClick={() => setLightboxImage(imgSrc)}
                />
                <div className="absolute bottom-2 right-2 opacity-0 group-hover/img:opacity-100 transition-opacity">
                    <a
                        href={imgSrc}
                        download={img.filename || `ai-image-${i + 1}.${IMAGE_EXTENSIONS[img.mimeType || ''] || 'png'}`}
                        className="flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-medium text-white bg-black/60 backdrop-blur-sm hover:bg-black/80 transition-colors"
                    >
                        ⬇ {t('chat.download', 'Download')}
                    </a>
                </div>
            </div>
            );
        })}
    </div>
    {left && line && (
        <p className="mt-1 text-[11px] text-[var(--text-muted)]">{t(line.key, line.en, { left: left.left, limit: left.limit })}</p>
    )}
    </>
    );
};

// AI Generated Audio — Premium Player with Album Art
export const GeneratedAudio = ({ msg }: { msg: ChatMessage }) => {
    const { t } = useTranslation();
    // Use first image in the message as album art (generated in parallel)
    const albumArt = msg.images && msg.images.length > 0
        ? (resolveUrl((msg.images as GeneratedImage[])[0].url) || `data:${(msg.images as GeneratedImage[])[0].mimeType};base64,${(msg.images as GeneratedImage[])[0].data}`)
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
                const audioSrc = resolveUrl(audio.url) || (audio.data ? `data:${audio.mimeType};base64,${audio.data}` : null);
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
                        src={resolveUrl(vid.url)}
                    />
                </div>
                <div className="px-4 pb-3 flex justify-end">
                    <a href={resolveUrl(vid.url)} download={`ai-video-${stamp}.mp4`}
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


// Files a tool built (a presentation): one card per file with the two
// actions that matter — open where it lives (Nextcloud Office) or download.
// Rendered from the tool RESULT, not from the model's text, so a deck is
// never lost because the reply forgot the link.
const fileSize = (n: number) => (Number(n) > 0 ? (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`) : '');
/** A deck, a Word document, an Excel workbook (create_spreadsheet) or any other file. */
function fileKind(f: GeneratedFile) {
    if (f.kind === 'presentation' || /\.pptx$/i.test(f.name || '')) return 'presentation';
    if (f.kind === 'word' || /\.docx$/i.test(f.name || '')) return 'word';
    if (f.kind === 'spreadsheet' || /\.xlsx$/i.test(f.name || '')) return 'spreadsheet';
    return 'file';
}
const FILE_KIND_ICON = { presentation: '📊', word: '📝', spreadsheet: '📗', file: '📄' };

export const GeneratedFiles = ({ msg }: { msg: ChatMessage }) => {
    const { t } = useTranslation();
    return (
        <div className="mt-3 flex flex-col gap-2" data-testid="generated-files">
            {(msg.files as GeneratedFile[]).map((f: GeneratedFile, i: number) => {
                const url = resolveUrl(chatFileDownloadPath(f));
                const kind = fileKind(f);
                const meta = [
                    f.slideCount ? t('chat.files.slides', '{count} slides', { count: f.slideCount }) : null,
                    fileSize(f.size as number) || null,
                    f.path || null,
                ].filter(Boolean).join(' · ');
                return (
                    <div key={i} className="flex items-center gap-3 px-3 py-2.5 rounded-xl border border-[var(--border-subtle)] max-w-md bg-[var(--bg-tertiary)]">
                        <div className="w-9 h-9 rounded-lg flex items-center justify-center text-base shrink-0 bg-[var(--bg-secondary)]" aria-hidden="true" data-file-kind={kind}>
                            {FILE_KIND_ICON[kind]}
                        </div>
                        <div className="min-w-0 flex-1">
                            <div className="text-sm font-medium truncate" title={f.name}>{f.name || t('chat.files.file', 'File')}</div>
                            {meta && <div className="text-[11px] text-[var(--text-secondary)] truncate">{meta}</div>}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                            {f.documentId && (
                                <button type="button" onClick={() => openLibraryDocument(f.documentId as string)} className="px-2.5 py-1 rounded-lg text-xs font-medium text-white [background:var(--accent-primary,#123a5e)]" data-testid="generated-file-open">
                                    {t('chat.files.open', 'Open')}
                                </button>
                            )}
                            {f.webUrl && (
                                <a href={f.webUrl} target="_blank" rel="noopener noreferrer" className="px-2.5 py-1 rounded-lg text-xs font-medium text-white [background:var(--accent-primary,#123a5e)]">
                                    {t('chat.files.open_nextcloud', 'Open in Nextcloud Office')}
                                </a>
                            )}
                            {url && (
                                <a href={url} download={f.name || true} className="px-2.5 py-1 rounded-lg text-xs font-medium border border-[var(--border-subtle)] hover:bg-[var(--bg-secondary)]">
                                    {t('chat.download', 'Download')}
                                </a>
                            )}
                        </div>
                    </div>
                );
            })}
        </div>
    );
};
