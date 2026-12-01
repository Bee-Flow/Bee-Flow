// @typecheck strict
'use strict';

const { bestEffort, fallback } = require('../../../utils/bestEffort');
const { sanitizeUnicode } = require('../../../utils/unicodeSanitizer');
const { IMAGE_FILENAME_SCHEMA, imageFilename } = require('../../../core/media/imageFilename.mts');
const { reviewAppOutput } = require('./imageReview.mts');
const { asksFirst } = require('./workMode.mts');

const APP_IMAGE_TOOL = 'app_generate_image';
const CHAT_IMAGE_TOOL = 'generate_image';

const seams = {
    integrations: () => require('../../../core/integrations/integrationTools'),
    chatImageTool: () => require('../../../core/tools/imageGenTool'),
    apps: () => require('../../../stores/studioAppStore'),
    storage: () => require('../../../stores/storageStore'),
    shield: () => require('../../../core/privacy/orgShield'),
    piiGate: () => require('../../../core/privacy/toolPiiGate'),
    generation: () => require('../../../core/media/imageGeneration.mts'),
    assets: () => require('../../../appStudio/appAssetStore.mts'),
};

/** @typedef {Partial<Express.Session>|null|undefined} Session */
/** @typedef {{ appId?: string|null }} Draft */

/**
 * Use the chat integration's runtime access checks and the user's actual org
 * for image model selection and billing, including when editing an older app.
 * @param {string} userId
 * @param {Session} session
 */
async function imageAccess(userId, session) {
    const { resolveRuntimeAppGate } = seams.integrations();
    const gate = await resolveRuntimeAppGate({ userId, session, isAdmin: session?.isAdmin === true });
    return { allowed: gate.isAppOn('image-gen'), orgId: gate.userOrgId === '__system__' ? null : gate.userOrgId };
}

/**
 * The image tool is available to every builder model when chat image generation
 * is configured and the member is allowed to use it.
 * @param {{ userId: string, session: Session, draftWrap: Draft, reviews?: import('../../../core/media/imageReview.mts').ReviewQueue }} options
 */
async function prepareAppImageTool({ userId, session, draftWrap, reviews }) {
    try {
        const { allowed, orgId } = await imageAccess(userId, session);
        if (!allowed) return null;
        const { imageGenToolFor } = seams.chatImageTool();
        const chatTool = await imageGenToolFor({ userId, orgId });
        if (!chatTool) return null;
        const { prompt, aspect_ratio, model } = chatTool.function.parameters.properties;
        return {
            schema: {
                type: 'function',
                function: {
                    name: APP_IMAGE_TOOL,
                    description: 'Generate one image and save it as a file of this app. Use when the user asks for an original image as part of the app. For a new app, call app_set_meta first to save it. Describe the subject, composition and style without including personal data or copying app records into the prompt. Inspect the visual preview of every output. After success, place the returned ref at the requested spot using the app editing tools: image props.src (with appropriate alt text; clear props.srcFrom if it would override a requested replacement), style.backgroundImage where supported, or the theme design.logoUrl for a logo. Respect the current screen or component selection. Refer to the file by its filename when speaking to the user. Reuse the ref if the same image is needed again. If generation fails, tell the user why and do not retry automatically.',
                    parameters: {
                        type: 'object',
                        properties: { prompt, filename: IMAGE_FILENAME_SCHEMA, ...(aspect_ratio ? { aspect_ratio } : {}), ...(model ? { model } : {}) },
                        required: ['prompt'],
                    },
                },
            },
            execute: (/** @type {import('../../../appStudio/builderTools').ToolArgs} */ args) =>
                generateAppImage(args, { userId, session, draftWrap, reviews }),
        };
    } catch (e) {
        return fallback('AppStudioBuilder:image-tool-discovery', e, null);
    }
}

/**
 * @param {import('../../../appStudio/builderTools').ToolArgs} args
 * @param {{ userId: string, session: Session, draftWrap: Draft, reviews?: import('../../../core/media/imageReview.mts').ReviewQueue }} options
 */
async function generateAppImage(args, { userId, session, draftWrap, reviews }) {
    const prompt = typeof args.prompt === 'string' ? sanitizeUnicode(args.prompt).clean.trim() : '';
    if (!prompt) return { error: 'Describe the image to generate.' };
    if (!draftWrap.appId) return { error: 'Name and save this app with app_set_meta before generating an image.' };

    const { generateImage, ImageGenerationError } = seams.generation();
    const { HttpError } = require('../../../core/http/errors');
    try {
        const { allowed, orgId } = await imageAccess(userId, session);
        if (!allowed) return { error: 'You do not have access to image generation.' };

        const app = await seams.apps().getStudioApp(draftWrap.appId);
        if (!app || app.userId !== userId) return { error: 'Only the app owner can generate images for this app.' };
        if (!seams.storage().isAvailable()) return { error: 'File storage for this app is unavailable.' };

        await seams.assets().assertAssetQuota(app, 1);
        const shield = await seams.shield().resolveShieldFor({ orgId, userId });
        const refusal = await seams.piiGate().refuseToolCall({
            toolName: CHAT_IMAGE_TOOL, args: { prompt }, shield,
        });
        if (refusal) return { error: refusal.modelError };

        const { mediaUsageFields } = require('../../../core/tools/mediaUsage');
        const image = await generateImage({
            prompt,
            aspectRatio: typeof args.aspect_ratio === 'string' ? args.aspect_ratio : null,
            model: typeof args.model === 'string' ? args.model : null,
            who: mediaUsageFields(null, { userId, orgId }),
        });

        return await saveGeneratedImage(app, image.imageBase64, args.filename, reviews);
    } catch (e) {
        if (e instanceof ImageGenerationError || e instanceof HttpError) return { error: e.message };
        bestEffort('AppStudioBuilder:image-tool-execution', e);
        return { error: 'The image could not be generated and saved to the app.' };
    }
}

/**
 * @param {import('../../../appStudio/appAssetStore.mts').AssetApp} app
 * @param {string} imageBase64
 * @param {unknown} name
 * @param {import('../../../core/media/imageReview.mts').ReviewQueue} [reviews]
 */
async function saveGeneratedImage(app, imageBase64, name, reviews) {
    const { ASSET_LIMITS, sniffAssetMime } = require('../../../appStudio/appAssets.mts');
    const bytes = Buffer.from(imageBase64, 'base64');
    if (bytes.length > ASSET_LIMITS.MAX_ASSET_BYTES) return { error: 'The generated image exceeds the app file size limit.' };
    const mime = sniffAssetMime(bytes);
    if (!mime?.startsWith('image/')) return { error: 'The image provider returned an unsupported image format.' };

    const asset = await seams.assets().storeAsset(app, bytes, mime);
    const filename = imageFilename(name, mime, 'generated-image');
    return { ref: asset.ref, filename, visualReview: await reviewAppOutput(reviews, bytes, filename, 'generated') };
}

/**
 * @param {import('../../../appStudio/builderTools').ToolArgs} args
 * @param {Pick<import('./turnClosing').BuilderTurn, 'proposedPlan'>} turn
 * @param {Pick<import('./buildRound').BuildCtx, 'workMode'>} ctx
 * @param {import('./buildRound').BuildCtx['generateAppImage'] | import('./buildRound').BuildCtx['cropAppImage']} [execute]
 */
async function runAppImageTool(args, turn, ctx, execute) {
    if (!execute) return { error: 'This image tool is not available for this turn.' };
    if (turn.proposedPlan || (asksFirst(ctx.workMode?.mode) && !ctx.workMode?.approved)) {
        return { error: 'Wait for the user to approve the plan before creating or cropping images.' };
    }
    return execute(args);
}

module.exports = { APP_IMAGE_TOOL, prepareAppImageTool, runAppImageTool, seams };
