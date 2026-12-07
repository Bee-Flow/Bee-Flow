/**
 * The address a surface's media (Image, Video, AudioPlayer, Avatar) loads from.
 *
 * Only https or this server's own /api/ paths may load (the core's isAllowedA2uiMediaUrl, checked on the address as
 * the surface sent it). An /api/ path is resolved against the API base the rest of the chat uses (API_BASE: a prefix
 * when the app runs embedded, as in Nextcloud), so a stored file loads there too. Whether it may load without a click
 * is decided on the address as sent as well: the server's own path is trusted, another host waits for the reader.
 */
import { isAllowedA2uiMediaUrl } from '@shared/a2ui/index.mjs';
import { isTrustedImageSource } from '@/components/renderers/remoteImages';
import { API_BASE } from '@/utils/helpers';

export interface A2uiMedia {
    /** What goes into `src`. */
    src: string;
    /** It is this server's own file (or same-origin): it may load without the reader asking. */
    trusted: boolean;
}

/** The media to load for a surface's address, or null when it may not be loaded. */
export function a2uiMedia(value: string, apiBase: string = API_BASE): A2uiMedia | null {
    const url = value.trim();
    if (!url || !isAllowedA2uiMediaUrl(url)) return null;
    if (url.startsWith('/api/')) return { src: `${apiBase || ''}${url}`, trusted: true };
    return { src: url, trusted: isTrustedImageSource(url) };
}
