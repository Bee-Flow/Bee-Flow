// Dashboard-specific display widgets shared by the Usage tabs: the source
// details of a ledger row and a member's avatar.

import { usageSourceDetails } from '@/components/shared/usageAreaMeta';
import { paint } from './shell/paint';

// ── Source details ───────────────────────────────────────────────────────────
// A ledger `source` with the icon and colour of the area it rolls up to (the
// shared vocabulary, shared/usageAreas.generated.mjs), so this list and the
// Adoption report never disagree. The name is unique per source (the area's
// name, plus the raw source where the area has several), since the lists and
// filters here are keyed by source. Pass `t` for the translated area name;
// without it the English name is used.
type SourceTranslate = (key: string, fallback: string) => string;
export const getSourceDetails = (source: string, t?: SourceTranslate) => usageSourceDetails(source, t);

// ── Avatar ───────────────────────────────────────────────────────────────────
interface AvatarProps {
    user?: { display_name?: string; avatarType?: string | null; avatar?: string | null } | null;
    name?: string;
    color: string;
    size?: number;
}

const BASE = 'flex shrink-0 items-center justify-center rounded-full';

/** The size (and, for an initial, the tint of the data colour) is data, so it is set through the ref. */
const sized = (size: number, extra: Record<string, string> = {}) => (el: HTMLElement | null) =>
    paint(el, { width: `${size}px`, height: `${size}px`, ...extra });

export const Avatar = ({ user, name, color, size = 26 }: AvatarProps) => {
    const displayName = user?.display_name || name || '?';
    const avatarType = user?.avatarType;
    const avatar = user?.avatar;
    if (avatarType === 'emoji' && avatar) {
        return (
            <div className={`${BASE} border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] leading-none`} ref={sized(size, { 'font-size': `${Math.round(size * 0.5)}px` })}>
                {avatar}
            </div>
        );
    }
    if (avatarType === 'url' && avatar) {
        return <img src={avatar} alt={displayName} className={`${BASE} object-cover`} ref={sized(size)} />;
    }
    return (
        <div
            className={`${BASE} font-semibold ${color ? 'text-[var(--ui-text)]' : 'bg-[var(--ui-primary)] text-[var(--ui-on-primary)]'}`}
            ref={sized(size, {
                'font-size': `${Math.max(12, Math.round(size * 0.42))}px`,
                ...(color ? { 'background-color': `color-mix(in srgb, ${color} 22%, var(--ui-bg-subtle))` } : {}),
            })}
        >
            {displayName[0].toUpperCase()}
        </div>
    );
};
