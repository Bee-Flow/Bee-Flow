/**
 * The A2UI components that only show something: Text (through the chat's own Markdown renderer), Image, Icon, Video,
 * AudioPlayer and Divider.
 *
 * Media addresses: only https or this server's own /api/ paths, resolved like the rest of the chat (./media.ts);
 * anything else draws nothing. An image on another host waits for a click, as images in an answer do
 * (renderers/remoteImages.tsx), and an image that fails to load takes no room. A cropped image is cut around its
 * focus (its own, else the focal point its address carries) and an aspect shapes its frame (the core's imageFrame). Video and audio fetch nothing until the
 * person presses play, and a poster only shows from this server.
 */
import type { LucideProps } from 'lucide-react';
import { createElement, useContext, useState, type CSSProperties } from 'react';
import { imageFrame } from '@shared/a2ui/index.mjs';
import MarkdownRenderer from '@/components/renderers/MarkdownRenderer';
import { SafeImage } from '@/components/renderers/remoteImages';
import { cx, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { a2uiIcon } from './icons';
import { useStoredFileUrl } from '@/components/chat/storedFileScope';
import { a2uiMedia } from './media';
import type { NodeProps } from './nodeProps';
import { evalProp, evalText, InlineTextContext, propString, useA2uiEnv } from './renderEnv';

/**
 * The Bee Flow catalogue's type scale: a display figure, three heading sizes and a small label. Each is plain text in
 * its own size, never Markdown; headings are headings for a screen reader (below the chat's own levels).
 */
const INK = 'font-semibold text-[var(--ui-text)]';
const TYPE_VARIANT: Readonly<Record<string, { className: string; level?: number }>> = Object.freeze({
    display: { className: cx('a2ui-figure text-[3rem] leading-none tracking-[-0.035em]', INK) },
    h1: { className: cx('text-[1.625rem] leading-[1.15] tracking-[-0.02em]', INK), level: 2 },
    h2: { className: cx('text-[1.25rem] leading-[1.25] tracking-[-0.015em]', INK), level: 3 },
    h3: { className: cx('text-[1.0625rem] leading-[1.3] tracking-[-0.01em]', INK), level: 4 },
    label: { className: cx(TEXT_XS, 'font-medium tracking-[0.01em] text-[var(--ui-text-muted)]') },
});

// A heading the model wrote as Markdown ('## Title') still reads as the title alone.
const HEADING_MARKS = /^#{1,6}[ \t]+/;

function A2uiTypeText({ text, variant, inline, shell }: { text: string; variant: string; inline: boolean; shell: NodeProps['shell'] }) {
    const spec = TYPE_VARIANT[variant];
    const heading = spec.level !== undefined && !inline ? { role: 'heading', 'aria-level': spec.level } : {};
    const Wrapper = inline ? 'span' : 'div';
    return (
        <Wrapper {...shell.aria} {...heading} data-a2ui="Text" data-variant={variant} className={cx('min-w-0 break-words', spec.className, shell.className)}>
            {text.replace(HEADING_MARKS, '')}
        </Wrapper>
    );
}

export function A2uiText({ c, at, shell }: NodeProps) {
    const env = useA2uiEnv();
    const inline = useContext(InlineTextContext);
    const text = evalText(env, at, c.text);
    if (!text) return null;
    const variant = propString(c, 'variant', 'body');
    if (Object.hasOwn(TYPE_VARIANT, variant)) return <A2uiTypeText text={text} variant={variant} inline={inline} shell={shell} />;
    const caption = variant === 'caption';
    const Wrapper = inline ? 'span' : 'div';
    return (
        <Wrapper
            {...shell.aria}
            data-a2ui="Text"
            data-variant={caption ? 'caption' : undefined}
            className={cx('min-w-0 break-words', caption ? cx(TEXT_SM, 'text-[var(--ui-text-muted)]') : TEXT_MD, shell.className)}
        >
            <MarkdownRenderer content={text} inline={inline} />
        </Wrapper>
    );
}

const FIT: Record<string, string> = {
    contain: 'object-contain',
    cover: 'object-cover',
    fill: 'object-fill',
    none: 'object-none',
    scaleDown: 'object-scale-down',
};

const IMAGE_VARIANT: Record<string, string> = {
    icon: 'size-6',
    avatar: 'size-10 rounded-full',
    smallFeature: 'size-[100px] rounded-[var(--ui-radius-md)]',
    mediumFeature: 'w-full max-w-[300px] rounded-[var(--ui-radius-md)]',
    largeFeature: 'w-full max-h-[400px] rounded-[var(--ui-radius-md)]',
    header: 'h-[200px] w-full rounded-[var(--ui-radius-md)]',
};

const COVER_BY_DEFAULT = new Set(['avatar', 'header', 'smallFeature', 'icon']);
/** Variants whose size is fixed on both sides: an aspect cannot reshape them. */
const FIXED_SHAPE = new Set(['avatar', 'smallFeature', 'icon']);

/**
 * Where the picture is cut and the frame's shape. Inline, because both come from the surface's data (a focal point
 * per picture), not from a fixed set a class could name.
 */
function frameStyle(frame: ReturnType<typeof imageFrame>, variant: string): CSSProperties | undefined {
    const aspect = frame.aspectRatio && !FIXED_SHAPE.has(variant) ? frame.aspectRatio : null;
    if (!frame.objectPosition && !aspect) return undefined;
    return {
        ...(frame.objectPosition ? { objectPosition: frame.objectPosition } : {}),
        ...(aspect ? { aspectRatio: aspect, height: 'auto' } : {}),
    };
}

export function A2uiImage({ c, at, shell }: NodeProps) {
    const env = useA2uiEnv();
    const scoped = useStoredFileUrl();
    // The address that failed to load: the image collapses instead of leaving an empty box with its alt text.
    const [failed, setFailed] = useState<string | null>(null);
    const url = evalText(env, at, c.url);
    const media = a2uiMedia(scoped(url));
    if (!media || failed === media.src) return null;
    const variant = Object.hasOwn(IMAGE_VARIANT, propString(c, 'variant', '')) ? propString(c, 'variant', '') : 'mediumFeature';
    const frame = imageFrame({ url, focus: evalText(env, at, c.focus), aspect: propString(c, 'aspect', '') });
    // A shaped frame crops: filling it would stretch the picture.
    const fitName = propString(c, 'fit', COVER_BY_DEFAULT.has(variant) || frame.aspectRatio ? 'cover' : 'fill');
    const alt = evalText(env, at, c.description);
    const props = {
        ...shell.aria,
        src: media.src,
        loading: 'lazy' as const,
        'data-a2ui': 'Image',
        className: cx('block shrink-0', IMAGE_VARIANT[variant], FIT[fitName] ?? FIT.fill, shell.className),
        style: frameStyle(frame, variant),
        onError: () => setFailed(media.src),
    };
    return media.trusted ? <img {...props} alt={alt} /> : <SafeImage {...props} alt={alt} />;
}

// Path data only: commands, numbers, separators. Nothing that could be markup or a reference.
const SVG_PATH = /^[MmLlHhVvCcSsQqTtAaZz0-9eE.,\s+-]{1,4000}$/;

function svgPathOf(env: ReturnType<typeof useA2uiEnv>, at: NodeProps['at'], name: unknown): string | null {
    if (!name || typeof name !== 'object' || Array.isArray(name) || !('svgPath' in name)) return null;
    // nosemgrep: ajinabraham.njsscan.dos.regex_dos.regex_dos -- SVG_PATH is one anchored character class with a bounded count (at most 4000): linear
    const d = evalText(env, at, (name as Record<string, unknown>).svgPath);
    return SVG_PATH.test(d) ? d : null;
}

/** Icons are quiet: muted, never filled with a colour. */
const ICON = 'size-5 shrink-0 text-[var(--ui-text-muted)]';

export function A2uiIcon({ c, at, shell }: NodeProps) {
    const env = useA2uiEnv();
    const labelled = !!shell.aria['aria-label'];
    const a11y = labelled ? { role: 'img', ...shell.aria } : { 'aria-hidden': true as const };
    const d = svgPathOf(env, at, c.name);
    if (d) {
        return (
            <svg {...a11y} data-a2ui="Icon" viewBox="0 0 24 24" fill="currentColor" className={cx(ICON, shell.className)}>
                <path d={d} />
            </svg>
        );
    }
    const Icon = a2uiIcon(evalProp(env, at, c.name));
    if (!Icon) return null;
    const props: LucideProps & Record<`data-${string}`, string> = { ...a11y, 'data-a2ui': 'Icon', className: cx(ICON, shell.className) };
    return createElement(Icon, props);
}

export function A2uiVideo({ c, at, shell }: NodeProps) {
    const env = useA2uiEnv();
    const scoped = useStoredFileUrl();
    const media = a2uiMedia(scoped(evalText(env, at, c.url)));
    if (!media) return null;
    const poster = a2uiMedia(scoped(evalText(env, at, c.posterUrl)));
    return (
        <video
            {...shell.aria}
            data-a2ui="Video"
            controls
            preload="none"
            src={media.src}
            poster={poster?.trusted ? poster.src : undefined}
            className={cx('block max-h-[400px] w-full rounded-[var(--ui-radius-md)]', shell.className)}
        >
            <track kind="captions" />
        </video>
    );
}

export function A2uiAudio({ c, at, shell }: NodeProps) {
    const env = useA2uiEnv();
    const scoped = useStoredFileUrl();
    const media = a2uiMedia(scoped(evalText(env, at, c.url)));
    if (!media) return null;
    const description = evalText(env, at, c.description);
    return (
        <div {...shell.aria} data-a2ui="AudioPlayer" className={cx('flex min-w-0 flex-col gap-1.5', shell.className)}>
            {description && <p className={cx(TEXT_SM, 'm-0 text-[var(--ui-text-muted)]')}>{description}</p>}
            <audio controls preload="none" src={media.src} aria-label={description || undefined} className="block w-full">
                <track kind="captions" />
            </audio>
        </div>
    );
}

export function A2uiDivider({ c, shell }: NodeProps) {
    if (propString(c, 'axis', 'horizontal') === 'vertical') {
        return <div {...shell.aria} role="separator" aria-orientation="vertical" data-a2ui="Divider" className={cx('self-stretch border-l border-[var(--ui-border)]', shell.className)} />;
    }
    return <hr {...shell.aria} data-a2ui="Divider" className={cx('my-0 w-full border-0 border-t border-[var(--ui-border)] opacity-70', shell.className)} />;
}
