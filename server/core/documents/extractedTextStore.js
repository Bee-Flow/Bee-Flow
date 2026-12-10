// @typecheck strict
/**
 * Extracted-text tiering — keep small file extractions inline on the message
 * sidecar, offload large ones to RustFS so meta_json rows don't bloat.
 *
 * The sidecar always carries a usable representation of the file:
 *   - full text when below SIDECAR_INLINE_MAX_CHARS
 *   - head + tail snippet plus an `extractionKey` pointing at the full text in
 *     RustFS when above that threshold
 *
 * The history hydrator puts the full text back into later turns through
 * loadExtractedText (within a per-turn budget, cached here so a long chat does
 * not fetch the same file every turn); the read_attachment tool
 * (chatFiles.mts) reads the rest on request. The inline marker therefore names
 * no storage key and promises nothing: the hydrator replaces it with a note
 * that matches what the model can actually do.
 */

const crypto = require('crypto');
const storageStore = require('../../stores/storageStore');
const log = require('../../telemetry/log');

// Files at or below this size are persisted in full on the sidecar. Larger
// files get a head+tail snippet inline plus the full text on RustFS.
const SIDECAR_INLINE_MAX_CHARS = 8_000;
// When tiering kicks in, this much head + 1k tail is kept on the sidecar.
const SIDECAR_HEAD_CHARS = 6_000;
const SIDECAR_TAIL_CHARS = 1_000;
// The start of the marker between head and tail. The hydrator finds it by this
// text (older rows carry a longer form that started the same way).
const MIDDLE_MARKER_OPEN = '[…middle of ';

/**
 * @param {string} text   Full extracted text (whatever the caller wants stored)
 * @param {string} userId Owning user (for storage key namespace)
 * @param {string} name   Display name for the truncation marker
 * @returns {Promise<{ extractedText: string, extractionKey?: string, fullChars: number }>}
 */
async function persistExtractedText(text, userId, name) {
    const safe = typeof text === 'string' ? text : '';
    if (safe.length <= SIDECAR_INLINE_MAX_CHARS) {
        return { extractedText: safe, fullChars: safe.length };
    }

    // Try RustFS upload of the full text. If RustFS is unavailable, fall back
    // to a head+tail-only sidecar — at least the model still sees both ends.
    /** @type {string | null} */
    let extractionKey = null;
    if (storageStore.isAvailable() && userId) {
        try {
            const filename = `extract_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.txt`;
            const key = storageStore.buildKey(userId, 'extractions', filename);
            await storageStore.uploadSealedFile(key, Buffer.from(safe, 'utf8'), 'text/plain; charset=utf-8', { type: 'ud', id: userId });
            extractionKey = key;
            log.info(`[ExtractedTextStore] Tiered extraction → RustFS (${safe.length} chars, ${log.nameForLog(name)})`);
        } catch (err) {
            log.warn(`[ExtractedTextStore] Upload failed for ${log.nameForLog(name)}: ${/** @type {Error} */ (err).message}`);
        }
    }

    const head = safe.slice(0, SIDECAR_HEAD_CHARS);
    const tail = safe.slice(-SIDECAR_TAIL_CHARS);
    const sidecarText = `${head}\n\n${MIDDLE_MARKER_OPEN}${name || 'file'} left out here]\n\n${tail}`;

    /** @type {{ extractedText: string; fullChars: number; extractionKey?: string }} */
    const out = { extractedText: sidecarText, fullChars: safe.length };
    if (extractionKey) out.extractionKey = extractionKey;
    return out;
}

/**
 * Pull the full extracted text back from RustFS. Returns null on miss/failure.
 * The caller decides whether this person may read the key (historyHydrator's
 * maySignKey rule); this function only fetches.
 * @param {string} extractionKey
 */
async function loadExtractedText(extractionKey) {
    if (!extractionKey || !storageStore.isAvailable()) return null;
    try {
        const { stream } = await storageStore.streamFile(extractionKey);
        const chunks = [];
        for await (const chunk of stream) chunks.push(chunk);
        return Buffer.concat(chunks).toString('utf8');
    } catch (err) {
        log.warn(`[ExtractedTextStore] Load failed for ${extractionKey}: ${/** @type {Error} */ (err).message}`);
        return null;
    }
}

// Extraction keys name an immutable upload (a fresh random name per file), so a
// cached copy can never go stale. Bounded by entries, characters and age.
const CACHE_MAX_ENTRIES = 24;
const CACHE_MAX_CHARS = 4_000_000;
const CACHE_TTL_MS = 15 * 60 * 1000;
/** @type {Map<string, { text: string, at: number }>} */
const cache = new Map();
let cachedChars = 0;

/** @param {string} key */
function dropCached(key) {
    const hit = cache.get(key);
    if (!hit) return;
    cachedChars -= hit.text.length;
    cache.delete(key);
}

/**
 * loadExtractedText with a small in-process cache, for the per-turn history
 * replay: the same files come back on every turn of a chat.
 * @param {string} extractionKey
 * @param {{ now?: number, load?: (key: string) => Promise<string | null> }} [opts]
 */
async function loadExtractedTextCached(extractionKey, opts = {}) {
    if (!extractionKey) return null;
    const now = opts.now ?? Date.now();
    const hit = cache.get(extractionKey);
    if (hit && now - hit.at < CACHE_TTL_MS) {
        // Refresh its place in the eviction order.
        cache.delete(extractionKey);
        cache.set(extractionKey, hit);
        return hit.text;
    }
    dropCached(extractionKey);
    const text = await (opts.load || loadExtractedText)(extractionKey);
    if (typeof text !== 'string' || text.length > CACHE_MAX_CHARS) return text;
    cache.set(extractionKey, { text, at: now });
    cachedChars += text.length;
    for (const key of cache.keys()) {
        if (cache.size <= CACHE_MAX_ENTRIES && cachedChars <= CACHE_MAX_CHARS) break;
        dropCached(key);
    }
    return text;
}

/** Empty the cache (tests). */
function clearExtractedTextCache() {
    cache.clear();
    cachedChars = 0;
}

module.exports = {
    persistExtractedText,
    loadExtractedText,
    loadExtractedTextCached,
    clearExtractedTextCache,
    SIDECAR_INLINE_MAX_CHARS,
    MIDDLE_MARKER_OPEN,
};
