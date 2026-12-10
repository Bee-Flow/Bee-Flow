// @typecheck
/**
 * The chat's image tools: generate_image, built for each turn from what the
 * member may use, and list_images, the member's own images to reuse.
 *
 * generate_image per turn (imageGenToolsFor): `model` is an enum of short keys
 * of the models the organisation allows (core/media/imageModelKeys.mts; left
 * out when only one is allowed), `aspect_ratio` an enum, and `count` is capped
 * by IMAGE_MAX_PER_CALL and by what the member's image limit leaves. The AI
 * picks within that; the member chooses nothing in a settings panel. With the
 * limit used up the tool stays on the list with only a prompt: called, it
 * answers the limit (window, size, reset time), which the chat shows as a card.
 *
 * Every generated image is stored in the member's own storage and registered
 * as an asset (stores/imageAssets.mts) with a stable reference (`asset:<id>`):
 * the AI can put it in a document or a template field later. In an incognito
 * chat nothing is stored: the image is shown once and has no reference.
 */

const fs = require('fs');
const path = require('path');
const log = require('../../telemetry/log');
const { mediaUsageFields } = require('./mediaUsage');
const { IMAGE_FILENAME_SCHEMA, imageFilename, imageFilenameFromKey, imageStem } = require('../media/imageFilename.mts');
const { generateImages, ImageGenerationError, IMAGE_ASPECT_RATIOS } = require('../media/imageGeneration.mts');

/** The asset store, resolved at call time so a test can replace it. */
const toolSeams = {
    assets: () => require('../../stores/imageAssets.mts').imageAssetStore(),
};

const NO_WORKAROUND = 'Do NOT attempt to generate images using code, HTML, Canvas, WebGL, SVG, or any other workaround.';

/** What the model is told to do with each refusal; the user-facing reason follows it. */
const IMAGE_ERROR_LEAD = {
    not_configured: 'Image generation is not available. Tell the user and ask them to contact an administrator.',
    limit_reached: 'The user has reached their image limit. The chat already shows them when they can create images again; say so in one short sentence and do not try again.',
    no_image: 'Image generation failed. Tell the user and suggest trying a different prompt.',
    provider_error: 'Image generation failed. Tell the user what went wrong:',
};

/** The prompt goes to an image service outside Bee Flow, and the image shows its text: no hidden value in it, ever. */
const PROMPT_TEXT = 'A detailed description of the image to generate. Be specific about style, colors, composition, lighting, and subject. Placeholders such as [person_1] or [organization_2] stand for hidden values: never put them in the prompt or in text on the image; describe people and organisations in general words instead.';
const SHAPE_TEXT = 'The shape of the image. Choose it from the request and its purpose: a slide or a banner 16:9, a phone screen or a story 9:16, a portrait photo 3:4, otherwise 1:1.';
const REUSE_TEXT = 'Each image is shown to the user right away and gets a reference (ref, like asset:img_…): use that ref as the <img src> in a document (src="asset:img_…"; the document keeps the picture and fits it for print, never paste its bytes), or as the value of an image field of a template, instead of generating the image again. Use the filename when speaking to the user. Call list_images to find images from earlier in the conversation or uploaded by the user.';

/** The tool as the automations catalogue and the integration registry list it: no per-member choices. */
const IMAGE_GEN_TOOLS = [
    {
        type: 'function',
        function: {
            name: 'generate_image',
            description: `Generate an AI image based on a detailed text prompt. Use this when the user asks you to create, generate, draw, or design an image, picture, illustration, or visual. ${REUSE_TEXT} The imageUrl can also be placed on a slide as \`image.url\` in create_presentation / nextcloud_create_presentation.`,
            parameters: {
                type: 'object',
                properties: {
                    prompt: {
                        type: 'string',
                        description: PROMPT_TEXT
                    },
                    aspect_ratio: { type: 'string', enum: [...IMAGE_ASPECT_RATIOS], description: SHAPE_TEXT },
                },
                required: ['prompt']
            }
        }
    }
];

const LIST_IMAGES_TOOL = {
    type: 'function',
    function: {
        name: 'list_images',
        description: 'List the images the user can reuse: the ones uploaded or generated in this conversation, and their most recent images from other conversations. Each has a ref (asset:img_…) to use as the <img src> in a document or as the value of an image field of a template. Use this before generating a new image when the user refers to an image they already have ("this picture", "the logo I uploaded").',
        parameters: {
            type: 'object',
            properties: {
                scope: { type: 'string', enum: ['conversation', 'recent'], description: 'conversation: this conversation only (default); recent: the user\'s most recent images anywhere.' },
            },
        },
    },
};

/** At most this many images per call; IMAGE_MAX_PER_CALL sets it, 0 = no cap beyond the member's limit. */
function maxPerCall() {
    const { envCap } = require('../../utils/envNumber.mts');
    return envCap('IMAGE_MAX_PER_CALL', 4);
}

/**
 * How many images the member has left in their tightest window, or null when
 * no limit applies. Best effort: a failed read offers the tool as if no limit
 * applied (generating reserves the limit again, and fails closed).
 * @param {string | null | undefined} userId
 * @returns {Promise<{ window: string, limit: number, left: number } | null>}
 */
async function imagesLeftFor(userId) {
    if (!userId) return null;
    try {
        const quota = await require('../entitlements/imageQuota.mts').getImageQuota(userId);
        if (!quota) return null;
        /** @type {{ window: string, limit: number, left: number } | null} */
        let tightest = null;
        for (const [window, limit] of Object.entries(quota.limits)) {
            if (typeof limit !== 'number' || limit <= 0) continue;
            const left = Math.max(0, limit - (quota.used[/** @type {'hour'|'day'|'week'|'month'} */ (window)] || 0));
            if (!tightest || left < tightest.left) tightest = { window, limit, left };
        }
        return tightest;
    } catch (e) {
        log.warn('[ImageGen Tool] image limit not read for the tool list:', /** @type {Error} */ (e).message);
        return null;
    }
}

/**
 * The generate_image definition for one turn.
 * @param {{ choices: Array<{ key: string, label: string, hint: string }>, left: { window: string, limit: number, left: number } | null }} state
 */
function imageToolDefinition({ choices, left }) {
    if (left && left.left <= 0) {
        return {
            type: 'function',
            function: {
                name: 'generate_image',
                description: `The user has no images left right now (limit ${left.limit} per ${left.window}). If they ask for an image, call this tool once: the chat then shows them when they can create images again. Do not call it otherwise, and never make images another way. ${NO_WORKAROUND}`,
                parameters: { type: 'object', properties: { prompt: { type: 'string', description: 'What the user asked for.' } }, required: ['prompt'] },
            },
        };
    }
    const cap = maxPerCall();
    const most = Math.max(1, Math.min(cap > 0 ? cap : Number.MAX_SAFE_INTEGER, left ? left.left : Number.MAX_SAFE_INTEGER));
    /** @type {Record<string, unknown>} */
    const properties = {
        prompt: { type: 'string', description: PROMPT_TEXT },
        aspect_ratio: { type: 'string', enum: [...IMAGE_ASPECT_RATIOS], description: SHAPE_TEXT },
    };
    properties.filename = IMAGE_FILENAME_SCHEMA;
    if (choices.length > 1) {
        properties.model = {
            type: 'string', enum: choices.map((c) => c.key),
            description: `Which image model to use; leave it out for the default (${choices[0].key}). ${choices.map((c) => `${c.key}: ${c.hint}`).join('; ')}.`,
        };
    }
    if (most > 1) {
        properties.count = { type: 'integer', minimum: 1, maximum: most, description: `How many different images to make in one go (variants, options), 1 to ${most}. One call with count, never several calls.` };
    }
    const leftLine = left ? ` The user has ${left.left} of ${left.limit} images left this ${left.window}.` : '';
    return {
        type: 'function',
        function: {
            name: 'generate_image',
            description: `Generate AI images from a detailed text prompt. Use this when the user asks you to create, generate, draw, or design an image, picture, illustration, or visual.${leftLine} ${REUSE_TEXT} The imageUrl can also be placed on a slide as \`image.url\` in create_presentation / nextcloud_create_presentation.`,
            parameters: { type: 'object', properties, required: ['prompt'] },
        },
    };
}

/**
 * Image generation with the models this member's organisation allows and
 * the capacity their image limit leaves. Null when no model is configured.
 * @param {{ userId?: string | null, orgId?: string | null }} who
 */
async function imageGenToolFor({ userId, orgId }) {
    const { allowedImageModels } = require('../media/imageAllowedModels.mts');
    const choices = await allowedImageModels(orgId || null);
    return choices.length ? imageToolDefinition({ choices, left: await imagesLeftFor(userId) }) : null;
}

/** @param {Parameters<typeof imageGenToolFor>[0]} who */
async function imageGenToolsFor(who) {
    const tool = await imageGenToolFor(who);
    return tool ? [tool, LIST_IMAGES_TOOL] : [];
}

function isImageGenTool(name) {
    return name === 'generate_image';
}

/**
 * Store one generated image in the member's own storage (local disk without
 * object storage) and register it as an asset. Nothing is stored in incognito.
 * @param {{ imageBase64: string, mimeType: string }} image
 * @param {{ userId: string | null, orgId: string | null, conversationId: string | null, incognito: boolean, privateOnly?: boolean, filename?: string }} owner
 * @returns {Promise<{ imageUrl: string | null, ref: string | null }>}
 */
async function storeImage(image, owner) {
    if (owner.incognito) return { imageUrl: null, ref: null };
    try {
        const crypto = require('crypto');
        const storageStore = require('../../stores/storageStore');
        const name = imageFilename(owner.filename, image.mimeType, 'generated-image');
        const filename = `${crypto.randomBytes(8).toString('hex')}--${name}`;
        if (storageStore.isAvailable()) {
            const userId = owner.userId || 'anonymous';
            const key = storageStore.buildKey(userId, 'images', filename);
            const bytes = Buffer.from(image.imageBase64, 'base64');
            const mime = image.mimeType || 'image/png';
            // Sealed under the owner's key; an image without an owner has no key to seal under.
            if (owner.userId) await storageStore.uploadSealedFile(key, bytes, mime, { type: 'ud', id: owner.userId });
            else await storageStore.uploadFile(key, bytes, mime);
            log.info('[ImageGen Tool] Saved image to storage');
            return { imageUrl: storageStore.buildProxyUrl(key), ref: await registerAsset(key, image.mimeType, owner) };
        }
        if (owner.privateOnly) return { imageUrl: null, ref: null };
        const genDir = path.join(__dirname, '..', '..', 'data', 'uploads', 'generated');
        await fs.promises.mkdir(genDir, { recursive: true });
        await fs.promises.writeFile(path.join(genDir, filename), Buffer.from(image.imageBase64, 'base64'));
        log.info('[ImageGen Tool] Saved to local disk (no object storage configured)');
        return { imageUrl: `/uploads/generated/${filename}`, ref: null };
    } catch (e) {
        log.warn('[ImageGen Tool] Failed to save image:', /** @type {Error} */ (e).message);
        return { imageUrl: null, ref: null };
    }
}

/**
 * The stored image's address as the model reads it: with its focal point in the fragment (`#focus=x,y`), so a card
 * that crops the image keeps its subject in view. The address shown and stored with the message stays plain.
 * @param {string | null} imageUrl
 * @param {string} imageBase64
 * @returns {Promise<string | null>}
 */
async function withFocalPoint(imageUrl, imageBase64) {
    if (!imageUrl || !imageUrl.startsWith('/api/storage/file/')) return imageUrl;
    const { focalPointOf } = require('../media/focalPoint.mts');
    const { withImageFocus } = require('../../shared/a2ui/imageFrame.mjs');
    return withImageFocus(imageUrl, await focalPointOf(Buffer.from(imageBase64, 'base64')));
}

/**
 * @param {string} key @param {string | null} mimeType
 * @param {{ userId: string | null, orgId: string | null, conversationId: string | null }} owner
 * @returns {Promise<string | null>}
 */
async function registerAsset(key, mimeType, owner) {
    if (!owner.userId) return null;
    try {
        const asset = await toolSeams.assets().register({
            userId: owner.userId, organizationId: owner.orgId, conversationId: owner.conversationId,
            origin: 'generated', storageKey: key, mimeType,
        });
        return asset ? asset.ref : null;
    } catch (e) {
        log.warn('[ImageGen Tool] image not registered as an asset:', /** @type {Error} */ (e).message);
        return null;
    }
}

/**
 * Run generate_image: up to `count` images, each sent to the client as an
 * `image` event (with its reference and what is left of the limit) and stored.
 * @param {{ prompt?: unknown, aspect_ratio?: unknown, model?: unknown, count?: unknown, filename?: unknown }} args
 * @param {(type: string, data: Record<string, unknown>) => void} send
 * @param {import('express').Request | null | undefined} req
 * @param {(import('./mediaUsage').MediaCaller & { convId?: string | null, incognito?: boolean }) | null} [caller] the dispatch context
 */
async function executeImageGenTool(args, send, req, caller = null) {
    // The provider is outside Bee Flow: no real value the Privacy Shield has a placeholder for, and no placeholder.
    const prompt = require('../privacy/imagePrompt.mts').imagePromptForProvider(
        typeof args.prompt === 'string' ? args.prompt : '',
        caller?.conversationId || caller?.convId || null,
    );
    const who = mediaUsageFields(req, caller ? { ...caller, conversationId: caller.conversationId || caller.convId || null } : caller);
    let result;
    try {
        result = await generateImages({
            prompt,
            aspectRatio: typeof args.aspect_ratio === 'string' ? args.aspect_ratio : null,
            model: typeof args.model === 'string' ? args.model : null,
            count: typeof args.count === 'number' ? Math.min(args.count, maxPerCall() || args.count) : 1,
            who,
        });
    } catch (e) {
        if (!(e instanceof ImageGenerationError)) throw e;
        if (e.code === 'limit_reached' && e.reached) {
            const { window, limit, resetAt } = e.reached;
            return { error: `${IMAGE_ERROR_LEAD.limit_reached} ${NO_WORKAROUND}`, limitReached: { window, limit, resetAt: resetAt || null } };
        }
        return { error: `${IMAGE_ERROR_LEAD[e.code]} ${e.message} ${NO_WORKAROUND}` };
    }

    const owner = { userId: who.user_id, orgId: who.organization_id, conversationId: who.conversation_id, incognito: caller?.incognito === true };
    const stem = imageStem(args.filename) || 'generated-image';
    /** @type {Array<{ filename: string, ref: string | null, imageUrl: string | null }>} */
    const stored = [];
    for (const [i, image] of result.images.entries()) {
        const last = i === result.images.length - 1;
        const filename = imageFilename(result.images.length === 1 ? stem : `${stem.slice(0, 66)}-${i + 1}`, image.mimeType, 'generated-image');
        const saved = await storeImage(image, { ...owner, filename });
        stored.push({ filename, ...saved, imageUrl: await withFocalPoint(saved.imageUrl, image.imageBase64) });
        send('image', {
            data: image.imageBase64, mimeType: image.mimeType, filename,
            ...(saved.imageUrl ? { url: saved.imageUrl } : {}),
            ...(saved.ref ? { ref: saved.ref } : {}),
            // Under the last image: what is left of the limit.
            ...(last && result.remaining ? { remaining: result.remaining } : {}),
        });
    }

    const n = stored.length;
    const refs = stored.map((s) => s.ref).filter(Boolean);
    return {
        filename: stored[0]?.filename,
        success: true,
        message: `${n === 1 ? 'The image was' : `${n} images were`} generated and already shown to the user. Do NOT embed them again in your reply; describe briefly what was made or ask if they want changes.${refs.length ? ' To use an image in a document or a template field, pass its ref.' : ''}`,
        prompt,
        count: n,
        images: stored,
        // The first image on its own: create_presentation reads imageUrl.
        imageUrl: stored[0]?.imageUrl || null,
        ref: stored[0]?.ref || null,
        remaining: result.remaining,
    };
}

/**
 * Run list_images: the member's images of this conversation (or their most
 * recent ones), each with its reference. The images of this conversation are
 * registered on the way, so every upload of the conversation has a reference.
 * `conversationRows` is the conversation as the chat turn holds it: the earlier
 * rows it read (an agent chat's own conversation, rows opened with the session
 * key) and this turn's message, whose pictures are stored only when the turn ends.
 * @param {{ scope?: unknown }} args
 * @param {{ userId?: string | null, orgId?: string | null, conversationId?: string | null, convId?: string | null, incognito?: boolean, conversationRows?: (() => unknown) | null }} context
 */
async function executeListImages(args, context) {
    const userId = context.userId || null;
    if (!userId) return { error: 'No user context for images.' };
    const store = toolSeams.assets();
    const conversationId = context.conversationId || context.convId || null;
    const scope = args.scope === 'recent' ? 'recent' : 'conversation';
    if (scope === 'conversation' && conversationId && !context.incognito) {
        await registerConversationImages(userId, context.orgId || null, conversationId, context.conversationRows);
    }
    const assets = scope === 'conversation' && conversationId
        ? await store.listForConversation(userId, conversationId, 20)
        : await store.listRecent(userId, 20);
    return {
        scope,
        images: assets.map((a) => ({ ref: a.ref, origin: a.origin, ...(a.origin === 'generated' ? { filename: imageFilenameFromKey(a.storageKey, a.mimeType) } : {}), createdAt: a.createdAt, inThisConversation: !!conversationId && a.conversationId === conversationId })),
        message: assets.length
            ? 'Use a ref as the <img src> in a document or as the value of an image field of a template.'
            : (scope === 'conversation' ? 'No images in this conversation yet. Try scope "recent", or ask the user to upload one.' : 'The user has no images yet.'),
    };
}

/**
 * Register the stored images of one conversation (uploads and generated ones)
 * that have no asset yet: from the rows the turn holds, else (a caller without
 * them) from the stored direct conversation. Best effort.
 * @param {string} userId @param {string | null} orgId @param {string} conversationId
 * @param {(() => unknown) | null | undefined} turnRows
 */
async function registerConversationImages(userId, orgId, conversationId, turnRows) {
    try {
        const rows = typeof turnRows === 'function' ? turnRows() : (await require('../../stores/agentStore').getDirectConversation(conversationId, userId, { restore: false }))?.messages;
        const messages = Array.isArray(rows) ? rows : [];
        const { imageKeysOfMessages } = require('../media/imageHistory.mts');
        const store = toolSeams.assets();
        for (const found of imageKeysOfMessages(messages, userId)) {
            await store.register({ userId, organizationId: orgId, conversationId, origin: found.origin, storageKey: found.key, mimeType: found.mimeType });
        }
    } catch (e) {
        log.warn('[ImageGen Tool] images of the conversation not registered:', /** @type {Error} */ (e).message);
    }
}

module.exports = { toolSeams, storeImage, IMAGE_GEN_TOOLS, LIST_IMAGES_TOOL, imageGenToolFor, imageGenToolsFor, isImageGenTool, executeImageGenTool, executeListImages };
