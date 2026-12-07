// @typecheck strict
/**
 * A2UI: how an Image fills its frame. A picture shown with `fit: cover` is cut to the frame's shape; where it is cut
 * decides whether a face or the subject stays in view.
 *
 * Two sources, the explicit one wins:
 *   - the Image's own `focus` (Bee Flow catalogue): top, center, bottom, left, right, or "x% y%";
 *   - the focal point Bee Flow computed when it stored the picture, carried in the address fragment
 *     (`/api/storage/file/...#focus=42,31`, x and y in percent). A fragment is never sent with the request, so the
 *     file served is the same and the browser fetches nothing extra; a surface keeps it wherever the address goes
 *     (a literal, a data model, a template).
 * `aspect` gives the frame a shape (IMAGE_ASPECTS); without it the frame follows the variant.
 *
 *   parseImageFocus(value)         {x, y} in percent, or null when it is not a focus
 *   focusOfImageUrl(url)           the focal point an address carries, or null
 *   withImageFocus(url, focus)     the address with that focal point (none when it is about the centre)
 *   imageFrame({url, focus, aspect})   the CSS object-position and aspect-ratio to draw it with (null: the default)
 */

/** The frame shapes an Image may ask for, width:height. */
export const IMAGE_ASPECTS = Object.freeze(['1:1', '4:3', '3:2', '16:9', '3:4']);

/** The focus words, as points in percent. */
const FOCUS_WORDS = Object.freeze({
    top: { x: 50, y: 0 }, center: { x: 50, y: 50 }, bottom: { x: 50, y: 100 }, left: { x: 0, y: 50 }, right: { x: 100, y: 50 },
});

/** The words, for a validation message and the prompt. */
export const IMAGE_FOCUS_WORDS = Object.freeze(Object.keys(FOCUS_WORDS));

const FRAGMENT_KEY = 'focus=';
/** How far from the centre a computed point must lie to be worth carrying (percent, per axis). */
const CENTRE_SLACK = 5;

/** @typedef {{ x: number, y: number }} ImageFocus */

/**
 * A percentage from 0 to 100 ("30", "30%", "12.5%"), or null.
 * @param {string} text
 */
function percent(text) {
    const t = text.endsWith('%') ? text.slice(0, -1) : text;
    if (!t || t.length > 8) return null;
    for (const ch of t) if (!'0123456789.'.includes(ch)) return null;
    const n = Number(t);
    return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
}

/**
 * Two percentages separated by a space or a comma, as {x, y}; null otherwise.
 * @param {string} text
 * @returns {ImageFocus | null}
 */
function pointOf(text) {
    const parts = text.split(',').join(' ').split(' ').filter(Boolean);
    if (parts.length !== 2) return null;
    const x = percent(parts[0]);
    const y = percent(parts[1]);
    return x === null || y === null ? null : { x, y };
}

/**
 * An Image's focus: a word (top, center, bottom, left, right) or x/y percentages ("30% 20%").
 * @param {unknown} value
 * @returns {ImageFocus | null}
 */
export function parseImageFocus(value) {
    if (typeof value !== 'string') return null;
    const text = value.trim().toLowerCase();
    if (Object.hasOwn(FOCUS_WORDS, text)) return { ...FOCUS_WORDS[/** @type {keyof typeof FOCUS_WORDS} */ (text)] };
    return text.length <= 24 ? pointOf(text) : null;
}

/**
 * The address and its fragment, split at the first `#`.
 * @param {string} url
 */
function splitFragment(url) {
    const at = url.indexOf('#');
    return at < 0 ? { base: url, fragment: '' } : { base: url.slice(0, at), fragment: url.slice(at + 1) };
}

/**
 * The focal point an address carries in its fragment (`#focus=42,31`), or null.
 * @param {unknown} url
 * @returns {ImageFocus | null}
 */
export function focusOfImageUrl(url) {
    if (typeof url !== 'string') return null;
    const { fragment } = splitFragment(url);
    const entry = fragment.split('&').find((part) => part.startsWith(FRAGMENT_KEY));
    return entry ? pointOf(entry.slice(FRAGMENT_KEY.length)) : null;
}

/**
 * The address with this focal point in its fragment, rounded to whole percents. A point about the centre (or none)
 * leaves the fragment out: a centred frame is the default.
 * @param {string} url
 * @param {ImageFocus | null | undefined} focus
 * @returns {string}
 */
export function withImageFocus(url, focus) {
    const { base, fragment } = splitFragment(url);
    const rest = fragment.split('&').filter((part) => part && !part.startsWith(FRAGMENT_KEY));
    const x = focus ? Math.round(Math.min(100, Math.max(0, focus.x))) : 50;
    const y = focus ? Math.round(Math.min(100, Math.max(0, focus.y))) : 50;
    const offCentre = Math.abs(x - 50) > CENTRE_SLACK || Math.abs(y - 50) > CENTRE_SLACK;
    const parts = offCentre ? [...rest, `${FRAGMENT_KEY}${x},${y}`] : rest;
    return parts.length ? `${base}#${parts.join('&')}` : base;
}

/**
 * How to draw an Image in its frame: the object-position (explicit focus, else the address's focal point) and the
 * aspect-ratio. Null where the renderer's default holds.
 * @param {{ url?: unknown, focus?: unknown, aspect?: unknown }} image
 * @returns {{ objectPosition: string | null, aspectRatio: string | null }}
 */
export function imageFrame(image) {
    const point = parseImageFocus(image.focus) ?? focusOfImageUrl(image.url);
    const aspect = typeof image.aspect === 'string' && IMAGE_ASPECTS.includes(image.aspect) ? image.aspect.split(':') : null;
    return {
        objectPosition: point ? `${point.x}% ${point.y}%` : null,
        aspectRatio: aspect ? `${aspect[0]} / ${aspect[1]}` : null,
    };
}
