/**
 * The icon a web page declares for its site (the one a browser shows in the tab), read from the page's own
 * `<link>` elements: for the sources of a web search, whose icon is kept as a copy (./siteIcons.mts).
 *
 *   declaredIcon($, baseUrl)   the icon's absolute https address, or ''
 *
 * The rules:
 *   - `rel` "icon" (also "shortcut icon") and "apple-touch-icon" count; a mask icon does not.
 *   - Raster only: a link that says it is SVG, or whose address ends in .svg, is passed over.
 *   - Of several, the one nearest the size a small tile needs at double density: a 16-pixel icon only when there
 *     is nothing larger, a 512-pixel one only when there is nothing smaller.
 *   - The address is resolved against the page's, https only, without credentials (./imageUrl.mts): an inline
 *     `data:` icon and a plain-http one give nothing. It names a file to fetch later, through the SSRF guard.
 */

import { httpsImageUrl } from './imageUrl.mts';

/** A parsed page, as far as this reads it: cheerio's `$`, whichever build of it loaded the page. */
export type ParsedPage = (selector: string) => { toArray(): Array<{ attribs?: Record<string, string | undefined> }> };

/** The pixels an icon is wanted at: a 32-pixel tile on a double-density screen. */
const WANTED = 64;
/** Below this an icon is blurred on a tile. */
const TOO_SMALL = 32;
/** The size assumed for a link that gives none: a tab icon, a home-screen icon. */
const TAB_ICON = 32;
const TOUCH_ICON = 180;
/** Links looked at per page: a page with more is not worth the work. */
const MAX_LINKS = 40;

type Kind = 'icon' | 'touch';

function kindOf(rel: string): Kind | null {
    const tokens = rel.toLowerCase().split(/\s+/).filter(Boolean);
    if (tokens.includes('icon')) return 'icon';
    return tokens.includes('apple-touch-icon') || tokens.includes('apple-touch-icon-precomposed') ? 'touch' : null;
}

/** The largest width a `sizes` attribute names ("16x16 32x32"), or 0 when it names none ("any", empty). */
function declaredSize(sizes: string): number {
    let largest = 0;
    for (const token of sizes.toLowerCase().split(/\s+/)) {
        const width = Number(token.split('x')[0]);
        if (Number.isInteger(width) && width > largest) largest = width;
    }
    return largest;
}

function isVector(type: string, address: string): boolean {
    if (type.toLowerCase().includes('svg')) return true;
    try {
        const path = new URL(address).pathname.toLowerCase();
        return path.endsWith('.svg') || path.endsWith('.svgz');
    } catch {
        return true;
    }
}

/** How far a size is from the wanted one: lower is better, and anything too small loses to anything that is not. */
function distance(size: number): number {
    return size < TOO_SMALL ? 1000 - size : Math.abs(Math.log2(size / WANTED));
}

export function declaredIcon($: ParsedPage, baseUrl?: string | null): string {
    let best = '';
    let bestDistance = Infinity;
    for (const { attribs = {} } of $('link[rel][href]').toArray().slice(0, MAX_LINKS)) {
        const kind = kindOf(attribs.rel || '');
        const address = kind ? httpsImageUrl(attribs.href, baseUrl || null) : '';
        if (!kind || !address || isVector(attribs.type || '', address)) continue;
        const d = distance(declaredSize(attribs.sizes || '') || (kind === 'touch' ? TOUCH_ICON : TAB_ICON));
        if (d < bestDistance) {
            best = address;
            bestDistance = d;
        }
    }
    return best;
}
