/**
 * Images in the conversation history the AI reads again on the next turn.
 *
 * A generated image is stored with the assistant message (`images`, each with
 * its storage `url` and, since assets exist, its `ref`), but the message text
 * holds no trace of it: the tool tells the model not to repeat the image. So
 * on the next turn the AI had nothing to point at, and made a new image when
 * asked to "put this image in a document". withImageReferences adds one short
 * line per image to the assistant text it reads (never to what is stored or
 * shown): `[image generated: asset:img_…]`.
 *
 * imageKeysOfMessages finds the member's own stored images in a conversation
 * (generated ones and uploaded attachments), for list_images.
 */

type StoredImage = { url?: unknown; ref?: unknown; storageKey?: unknown; filename?: unknown };
type MessageLike = { role?: unknown; content?: unknown; images?: unknown; attachments?: unknown };

const STORAGE_PATH = '/api/storage/file/';
const MAX_LINES = 10;

/** The reference the AI can reuse for one stored image: its asset ref, else its own storage URL. */
function referenceOf(image: StoredImage): string | null {
    if (typeof image.ref === 'string' && image.ref.startsWith('asset:')) return image.ref;
    if (typeof image.url === 'string' && image.url.includes(STORAGE_PATH)) return image.url;
    return null;
}

/** The reference lines of an assistant message's stored images ('' when it has none). */
export function imageReferenceLines(images: unknown): string {
    if (!Array.isArray(images)) return '';
    const refs = images
        .flatMap((img: StoredImage | null) => {
            const ref = img && typeof img === 'object' ? referenceOf(img) : null;
            if (!ref) return [];
            const name = typeof img?.filename === 'string' && img.filename ? ` (${img.filename.slice(0, 100)})` : '';
            return [`[image generated: ${ref}${name}]`];
        })
        .slice(0, MAX_LINES);
    return refs.join('\n');
}

/**
 * The content the AI reads for an assistant message with stored images: the
 * text plus one reference line per image. Array content gets a text part.
 * Anything else is returned as it was.
 */
export function withImageReferences<T>(content: T, images: unknown): T | string | unknown[] {
    const lines = imageReferenceLines(images);
    if (!lines) return content;
    if (typeof content === 'string') return content ? `${content}\n\n${lines}` : lines;
    if (Array.isArray(content)) return [...content, { type: 'text', text: lines }];
    if (content === null || content === undefined) return lines;
    return content;
}

/** True when the message is an assistant message whose stored images the AI should be told about. */
export function needsImageReferences(msg: MessageLike | null | undefined): boolean {
    return !!msg && msg.role === 'assistant' && imageReferenceLines(msg.images) !== '';
}

/** The storage key of an own-storage URL, or null. */
function keyOfUrl(url: string): string | null {
    const at = url.indexOf(STORAGE_PATH);
    if (at < 0) return null;
    let rest = url.slice(at + STORAGE_PATH.length);
    const q = rest.indexOf('?');
    if (q >= 0) rest = rest.slice(0, q);
    try { return rest.split('/').map((s) => decodeURIComponent(s)).join('/'); } catch { return null; }
}

const isImageType = (t: unknown): boolean => typeof t === 'string' && t.startsWith('image/');

type FoundImage = { key: string; origin: 'generated' | 'uploaded'; mimeType: string | null };
type Stored = { type?: unknown; storageKey?: unknown; url?: unknown };

/** Where one stored image or attachment lives: its storage key, else the key in its own-storage URL. */
const keyOf = (item: Stored | null | undefined): string | null => {
    if (!item) return null;
    if (typeof item.storageKey === 'string') return item.storageKey;
    return typeof item.url === 'string' ? keyOfUrl(item.url) : null;
};

/** The stored images one message carries: an answer's generated images, a question's uploaded pictures. */
function imagesOfMessage(m: MessageLike): FoundImage[] {
    if (m.role === 'assistant' && Array.isArray(m.images)) {
        return (m.images as Stored[]).map((img) => ({ key: keyOf(img) || '', origin: 'generated' as const, mimeType: null }));
    }
    if (m.role === 'user' && Array.isArray(m.attachments)) {
        return (m.attachments as Stored[])
            .filter((a) => a && isImageType(a.type))
            .map((a) => ({ key: keyOf(a) || '', origin: 'uploaded' as const, mimeType: String(a.type) }));
    }
    return [];
}

/** The member's own stored images in a list of messages: key, origin and type. */
export function imageKeysOfMessages(messages: readonly MessageLike[], userId: string): FoundImage[] {
    const own = `users/${userId}/`;
    const seen = new Set<string>();
    const out: FoundImage[] = [];
    for (const m of messages) {
        if (!m || typeof m !== 'object') continue;
        for (const found of imagesOfMessage(m)) {
            const { key } = found;
            if (!key.startsWith(own) || seen.has(key) || key.split('/').includes('..')) continue;
            seen.add(key);
            out.push(found);
        }
    }
    return out;
}

/** The images made in a conversation (asset refs of its assistant messages), oldest first, each ref once. */
export function madeImages(messages: unknown): Array<{ ref: string; name?: string }> {
    const out = new Map<string, { ref: string; name?: string }>();
    for (const msg of Array.isArray(messages) ? messages as MessageLike[] : []) {
        if (!msg || msg.role !== 'assistant' || !Array.isArray(msg.images)) continue;
        for (const img of msg.images as Array<StoredImage | null>) {
            const ref = img && typeof img.ref === 'string' && img.ref.startsWith('asset:') ? img.ref : null;
            if (!ref) continue;
            out.delete(ref);
            out.set(ref, { ref, ...(typeof img?.filename === 'string' && img.filename ? { name: img.filename } : {}) });
        }
    }
    return [...out.values()];
}
