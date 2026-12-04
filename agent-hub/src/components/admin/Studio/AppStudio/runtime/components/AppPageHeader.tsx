import React from 'react';
import type { ReactNode } from 'react';
import useTranslation from '@/hooks/useTranslation';
import AppIcon from '@/components/icons/AppIcon';
import { resolveBinding } from '../resolveBinding';
import { useRuntime } from '../RuntimeContext';
import { spaceSteps } from '../styleResolver';
import { textPartClasses } from '../styleKnobs/text';
import type { NodeStyle } from '../../inspector/appDefinition';
import type { BindingInput } from '../resolveBinding.types';
import type { NodeProps } from './appNode.types';
import TagChips, { hasTags } from './TagChips';

/**
 * App Studio runtime — 'page_header' (container). Spec: server/appStudio/componentSpecs.js.
 * Title/subtitle/icon on the left; the node's CHILDREN render right-aligned as
 * the action area (typically buttons). The optional divider closes the header.
 *
 * `titleFrom`/`subtitleFrom` bind the header to what is on screen. Without them
 * the title was a literal authored at design time, so the subject of the open
 * e-mail could only appear as a labelled field inside a record_detail — which is
 * exactly why the conversation view read like a form rather than a conversation.
 *
 * Look pass — `props.look` (spec: componentSpecs.js): 'plain' (default) is the
 * untouched original path; 'banner'/'hero' paint a primary band (soft wash /
 * gradient — token-derived, no literal colors, so text stays on the platform
 * text tokens and readable in both host themes); 'split' pushes the subtitle to
 * the right, muted, over the hairline; 'spotlight' (schema 3) is a primary band
 * with depth and a display title (css/bands.css). banner/hero drop the divider: the band
 * itself closes the header, and a rule under a filled band would read as a
 * second border.
 *
 * THE ACTION ROW MAY SHRINK, AND THEREFORE MAY WRAP.
 * It used to carry `flex-wrap shrink-0` together, which cannot both be true:
 * `shrink-0` sizes the row to max-content and refuses to yield a pixel, and a
 * box that is never asked to be narrower than its content never wraps. So the
 * whole width deficit landed on the `min-w-0 flex-1` text column, and a header
 * with five buttons rendered its title as "Projectr…" and its subtitle as
 * "Verwerken m…" — the two things the header exists to say, sacrificed for
 * buttons that are self-describing.
 *
 * Now the row wraps to its own line instead, and the title column keeps a
 * readable floor (`basis-64`). Below that floor the title still truncates, so
 * both it and the subtitle carry `title=` — clipped text a pointer can recover
 * is a different thing from clipped text that is simply gone.
 */

/** The raw bound value of `tagsFrom` (array or text); TagChips parses it. */
function boundRaw(binding: BindingInput, deps: Parameters<typeof resolveBinding>[1]) {
    return binding ? resolveBinding(binding, deps).value : null;
}

/** A bound value that is worth showing: a non-empty scalar. */
function boundText(binding: BindingInput, deps: Parameters<typeof resolveBinding>[1]) {
    if (!binding) return null;
    const { value } = resolveBinding(binding, deps);
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    return null;
}

// Two lines, not one. A subtitle may be up to 300 characters (spec) and a
// single truncated line of a 300-character sentence stops mid-word and tells
// the reader nothing — the screenshot that started this read "Lees als
// projectregels werkt op het gekozen …".
const SUBTITLE_CLAMP = 'text-sm mt-0.5 line-clamp-2 bfa-page_header__subtitle';

// The width a title gets before the action row is asked to wrap instead.
const TITLE_FLOOR = 'min-w-0 flex-1 basis-64';

// No `shrink-0`: see the header note. `ml-auto` keeps the row right-aligned
// both beside the title and on a line of its own.
const ACTION_ROW = 'flex items-center justify-end flex-wrap ml-auto bfa-page_header__actions';

const BAND_STYLES = {
    banner: {
        background: 'var(--app-primary-soft)',
        borderRadius: 'var(--app-radius, 8px)',
        padding: spaceSteps(5),
    },
    hero: {
        background: 'linear-gradient(160deg, color-mix(in srgb, var(--app-primary) 18%, transparent), color-mix(in srgb, var(--app-primary) 4%, transparent))',
        borderRadius: 'var(--app-radius, 8px)',
        padding: `${spaceSteps(10)} ${spaceSteps(6)}`,
    },
};

interface PageHeaderProps {
    title?: string;
    subtitle?: string | null;
    titleFrom?: BindingInput;
    subtitleFrom?: BindingInput;
    tagsFrom?: BindingInput;
    icon?: string | null;
    showDivider?: boolean;
    look?: string;
}

/** What the look-specific headers receive from AppPageHeader. */
interface HeaderParts {
    icon: string | null;
    title: string;
    subtitle: string | null;
    tags?: unknown;
    gap?: number;
    kids: ReactNode[];
    /** The text-knob classes for the title (textPartClasses); '' without knobs. */
    tk?: string;
}

function IconBadge({ icon, size = 'h-9 w-9' }: { icon: string | null; size?: string }) {
    if (!icon) return null;
    return (
        <span
            className={`inline-flex ${size} items-center justify-center rounded-md shrink-0 [background:var(--app-primary-soft)] [color:var(--app-primary)] bfa-page_header__icon`}
            aria-hidden="true"
        >
            <AppIcon name={icon} className="w-4.5 h-4.5" />
        </span>
    );
}

/** look 'hero' — a tall, centered, primary-gradient opening with breathing room. */
function HeroHeader({ icon, title, subtitle, tags, gap, kids, tk = '' }: HeaderParts) {
    return (
        <header
            className="w-full min-w-0 app-pageheader--hero bfa-page_header__root"
            data-app-pageheader="true"
            data-app-pageheader-look="hero"
            style={BAND_STYLES.hero}
        >
            <div className="flex flex-col items-center text-center" style={{ gap: spaceSteps(gap) }}>
                <IconBadge icon={icon} size="h-11 w-11" />
                <div className="min-w-0">
                    <h1 className={`text-3xl font-semibold break-words text-[var(--text-primary)]${tk} bfa-page_header__title`}>{title}</h1>
                    <TagChips value={tags} className="mt-2 justify-center bfa-page_header__tags" />
                    {subtitle ? (
                        <p className="text-base mt-1.5 break-words text-[var(--text-secondary)] bfa-page_header__subtitle">{subtitle}</p>
                    ) : null}
                </div>
                {kids.length ? (
                    <div
                        className="flex items-center justify-center flex-wrap bfa-page_header__actions"
                        style={{ gap: spaceSteps(2) }}
                        data-app-pageheader-actions="true"
                    >
                        {kids}
                    </div>
                ) : null}
            </div>
        </header>
    );
}

/**
 * look 'spotlight' (schema 3) — the confident opening: a primary band with depth (css/bands.css),
 * a display-size title and a lede, actions on a row below. It is an .app-band, so the text, the
 * icon chip and the buttons inside take the colours that read on the primary in every theme.
 */
function SpotlightHeader({ icon, title, subtitle, tags, kids, tk = '' }: HeaderParts) {
    return (
        <header
            className="w-full min-w-0 app-band app-band--primary app-pageheader--spotlight bfa-page_header__root"
            data-app-pageheader="true"
            data-app-pageheader-look="spotlight"
        >
            <div className="flex flex-col items-start gap-4 min-w-0">
                <IconBadge icon={icon} size="h-11 w-11" />
                <div className="min-w-0 flex flex-col gap-3">
                    <h1 className={`app-pageheader__display break-words${tk} bfa-page_header__title`}>{title}</h1>
                    <TagChips value={tags} className="bfa-page_header__tags" />
                    {subtitle ? <p className="app-pageheader__lede break-words bfa-page_header__subtitle">{subtitle}</p> : null}
                </div>
                {kids.length ? (
                    <div className="flex items-center flex-wrap gap-2 mt-2 bfa-page_header__actions" data-app-pageheader-actions="true">
                        {kids}
                    </div>
                ) : null}
            </div>
        </header>
    );
}

/** look 'split' — title left, subtitle right-aligned and muted, hairline below. */
function SplitHeader({ icon, title, subtitle, tags, gap, kids, showDivider, tk = '' }: HeaderParts & { showDivider: boolean }) {
    return (
        <header
            className="w-full min-w-0 app-pageheader--split bfa-page_header__root"
            data-app-pageheader="true"
            data-app-pageheader-look="split"
        >
            <div className="flex flex-wrap items-start" style={{ gap: spaceSteps(gap) }}>
                <IconBadge icon={icon} />
                <h1 className={`text-xl font-semibold truncate min-w-0 basis-48 grow text-[var(--text-primary)]${tk} bfa-page_header__title`} title={title}>{title}</h1>
                <TagChips value={tags} className="mt-1 bfa-page_header__tags" />
                {subtitle ? (
                    <p className="text-sm mt-0.5 text-right line-clamp-2 min-w-0 [color:var(--text-muted)]! max-w-[45%] bfa-page_header__subtitle" title={subtitle}>{subtitle}</p>
                ) : null}
                {kids.length ? (
                    <div
                        className={ACTION_ROW}
                        style={{ gap: spaceSteps(2) }}
                        data-app-pageheader-actions="true"
                    >
                        {kids}
                    </div>
                ) : null}
            </div>
            {showDivider ? (
                <hr className="mt-3 border-0 h-px w-full [background:var(--border-default)] bfa-page_header__divider" aria-hidden="true" />
            ) : null}
        </header>
    );
}

export default function AppPageHeader({ node, children }: NodeProps<PageHeaderProps>) {
    const { t } = useTranslation();
    const {
        title = t('studio_apps_runtime.page_header.title', 'Page title'), subtitle = null, titleFrom = null, subtitleFrom = null, tagsFrom = null,
        icon = null, showDivider = true,
    } = node.props || {};
    const { actionState, dataState, scope } = useRuntime();
    const deps = { actionState, dataState, scope };
    // The binding WINS when it resolves; the literal stays the fallback for the
    // editor canvas and for the moment before data arrives.
    const shownTitle = boundText(titleFrom, deps) ?? title;
    const shownSubtitle = boundText(subtitleFrom, deps) ?? subtitle;
    const shownTags = boundRaw(tagsFrom, deps);
    const gap = Number.isFinite(node.style?.gap) ? (node.style as NodeStyle).gap : 3;
    const kids = React.Children.toArray(children);
    const look = node.props?.look;

    if (look === 'hero') {
        return <HeroHeader icon={icon} title={shownTitle} subtitle={shownSubtitle} tags={shownTags} gap={gap} kids={kids} tk={textPartClasses(node.style)} />;
    }
    if (look === 'spotlight') {
        return <SpotlightHeader icon={icon} title={shownTitle} subtitle={shownSubtitle} tags={shownTags} kids={kids} tk={textPartClasses(node.style)} />;
    }
    if (look === 'split') {
        return <SplitHeader icon={icon} title={shownTitle} subtitle={shownSubtitle} tags={shownTags} gap={gap} kids={kids} showDivider={showDivider} tk={textPartClasses(node.style)} />;
    }

    const banner = look === 'banner';
    const titleEl = <h1 className={`text-xl font-semibold truncate text-[var(--text-primary)]${textPartClasses(node.style)} bfa-page_header__title`} title={shownTitle}>{shownTitle}</h1>;
    return (
        <header
            className={`w-full min-w-0${banner ? ' app-pageheader--banner' : ''} bfa-page_header__root`}
            data-app-pageheader="true"
            data-app-pageheader-look={banner ? 'banner' : undefined}
            style={banner ? BAND_STYLES.banner : undefined}
        >
            <div className="flex flex-wrap items-start" style={{ gap: spaceSteps(gap) }}>
                {icon ? (
                    <span
                        className="inline-flex h-9 w-9 items-center justify-center rounded-md shrink-0 [background:var(--app-primary-soft)] [color:var(--app-primary)] bfa-page_header__icon"
                        aria-hidden="true"
                    >
                        <AppIcon name={icon} className="w-4.5 h-4.5" />
                    </span>
                ) : null}
                <div className={TITLE_FLOOR}>
                    {hasTags(shownTags) ? (
                        <div className="flex items-center gap-2 min-w-0">
                            {titleEl}
                            <TagChips value={shownTags} className="shrink-0 bfa-page_header__tags" />
                        </div>
                    ) : titleEl}
                    {shownSubtitle ? (
                        <p className={SUBTITLE_CLAMP} title={shownSubtitle} style={{ color: 'var(--text-secondary)' }}>{shownSubtitle}</p>
                    ) : null}
                </div>
                {kids.length ? (
                    <div
                        className={ACTION_ROW}
                        style={{ gap: spaceSteps(2) }}
                        data-app-pageheader-actions="true"
                    >
                        {kids}
                    </div>
                ) : null}
            </div>
            {showDivider && !banner ? (
                <hr className="mt-3 border-0 h-px w-full [background:var(--border-default)] bfa-page_header__divider" aria-hidden="true" />
            ) : null}
        </header>
    );
}
