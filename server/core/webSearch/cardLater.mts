/**
 * What reaches a search's card after its text: the pictures that came late (./latePictures.mts) and the icons of
 * the sources' sites (./siteIcons.mts), as one update of the card. Neither holds up the answer: the model's result
 * and the first card have gone out when this starts.
 *
 *   cardIconsLater(card, { owner, pages, deps })     the icons of the card's sites on their way (host → own address),
 *                                                    or null when none is looked for
 *   cardLater(card, pictures, icons, onUpdate?)      the promise of the updated card (null: nothing came), or null
 *                                                    when nothing is on its way
 */

import { createRequire } from 'node:module';
import { imageHost } from './imageUrl.mts';
import { withIcons, withPictures, type WebSearchCard } from './searchCard.mts';
import { findSiteIcons, type IconDeps } from './siteIcons.mts';
import type { ImageOwner, StoredImage } from './webImages.mts';

const nodeRequire = createRequire(import.meta.url);
const { fallback } = nodeRequire('../../utils/bestEffort') as { fallback: <T>(label: string, err: unknown, value: T) => T };

/** A page the search read, as far as its site's icon goes: the icon it declared (./pageIcon.mts). */
export interface ReadPage { url?: unknown; pageIcon?: unknown }
type Pictures = Promise<Map<string, StoredImage>> | null | undefined;
type Icons = Promise<Map<string, string>> | null | undefined;

/**
 * The icons of the sites of `card`'s sources, kept for `owner`. A site one of whose pages the search read is asked
 * for the icon that page declared first.
 */
export function cardIconsLater(card: WebSearchCard, { owner, pages = [], deps }: {
    owner: ImageOwner | null | undefined; pages?: readonly ReadPage[]; deps?: IconDeps;
}): Promise<Map<string, string>> | null {
    const declared = new Map<string, string>();
    for (const page of pages) {
        if (typeof page.url !== 'string' || typeof page.pageIcon !== 'string' || !page.pageIcon) continue;
        const host = imageHost(page.url);
        if (host && !declared.has(host)) declared.set(host, page.pageIcon);
    }
    return findSiteIcons(card.sources, { owner, declared, deps });
}

/**
 * The card's one update with what came after the text. A part that fails costs only itself. `onUpdate` gets the
 * updated card too (a cache keeps it, so the same search again shows it at once).
 */
export function cardLater(card: WebSearchCard, pictures: Pictures, icons: Icons, onUpdate?: (updated: WebSearchCard) => void): Promise<WebSearchCard | null> | null {
    if (!pictures && !icons) return null;
    const kept = (pictures ?? Promise.resolve(new Map<string, StoredImage>()))
        .catch((err: unknown) => fallback('core/webSearch/cardLater:pictures', err, new Map<string, StoredImage>()));
    const found = (icons ?? Promise.resolve(new Map<string, string>()))
        .catch((err: unknown) => fallback('core/webSearch/cardLater:icons', err, new Map<string, string>()));
    return Promise.all([kept, found]).then(([images, siteIcons]) => {
        const updated = withIcons(withPictures(card, images), siteIcons);
        if (updated === card) return null;
        onUpdate?.(updated);
        return updated;
    });
}
