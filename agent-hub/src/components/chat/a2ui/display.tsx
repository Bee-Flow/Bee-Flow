/**
 * The A2UI components that only show something: Text (through the chat's own Markdown renderer), Image, Icon, Video,
 * AudioPlayer and Divider.
 *
 * Media addresses: only https or this server's own /api/ paths (the core's isAllowedA2uiMediaUrl); anything else draws
 * nothing. An image on another host waits for a click, as images in an answer do (renderers/remoteImages.tsx). Video
 * and audio fetch nothing until the person presses play, and a poster only shows from this server.
 */
import type { LucideProps } from 'lucide-react';
import { createElement, useContext } from 'react';
import { isAllowedA2uiMediaUrl } from '@shared/a2ui/index.mjs';
import MarkdownRenderer from '@/components/renderers/MarkdownRenderer';
import { isTrustedImageSource, SafeImage } from '@/components/renderers/remoteImages';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import { a2uiIcon } from './icons';
import type { NodeProps } from './nodeProps';
import { evalProp, evalText, InlineTextContext, propString, useA2uiEnv } from './renderEnv';

export function A2uiText({ c, at, shell }: NodeProps) {
    const env = useA2uiEnv();
    const inline = useContext(InlineTextContext);
    const text = evalText(env, at, c.text);
    if (!text) return null;
    const caption = propString(c, 'variant', 'body') === 'caption';
    const Wrapper = inline ? 'span' : 'div';
    return (
        <Wrapper
            {...shell.aria}
            data-a2ui="Text"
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

/** The media address to load, or null when it may not be loaded. */
function mediaUrl(value: string): string | null {
    const url = value.trim();
    return url && isAllowedA2uiMediaUrl(url) ? url : null;
}

export function A2uiImage({ c, at, shell }: NodeProps) {
    const env = useA2uiEnv();
    const url = mediaUrl(evalText(env, at, c.url));
    if (!url) return null;
    const variant = Object.hasOwn(IMAGE_VARIANT, propString(c, 'variant', '')) ? propString(c, 'variant', '') : 'mediumFeature';
    const fitName = propString(c, 'fit', COVER_BY_DEFAULT.has(variant) ? 'cover' : 'fill');
    return (
        <SafeImage
            {...shell.aria}
            src={url}
            alt={evalText(env, at, c.description)}
            loading="lazy"
            data-a2ui="Image"
            className={cx('block shrink-0', IMAGE_VARIANT[variant], FIT[fitName] ?? FIT.fill, shell.className)}
        />
    );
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
    const url = mediaUrl(evalText(env, at, c.url));
    if (!url) return null;
    const poster = mediaUrl(evalText(env, at, c.posterUrl));
    return (
        <video
            {...shell.aria}
            data-a2ui="Video"
            controls
            preload="none"
            src={url}
            poster={poster && isTrustedImageSource(poster) ? poster : undefined}
            className={cx('block max-h-[400px] w-full rounded-[var(--ui-radius-md)]', shell.className)}
        >
            <track kind="captions" />
        </video>
    );
}

export function A2uiAudio({ c, at, shell }: NodeProps) {
    const env = useA2uiEnv();
    const url = mediaUrl(evalText(env, at, c.url));
    if (!url) return null;
    const description = evalText(env, at, c.description);
    return (
        <div {...shell.aria} data-a2ui="AudioPlayer" className={cx('flex min-w-0 flex-col gap-1.5', shell.className)}>
            {description && <p className={cx(TEXT_SM, 'm-0 text-[var(--ui-text-muted)]')}>{description}</p>}
            <audio controls preload="none" src={url} aria-label={description || undefined} className="block w-full">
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
