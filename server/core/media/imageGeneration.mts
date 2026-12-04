/**
 * Image generation, for every surface that makes images (the chat tool, the
 * one-shot chat route, the icon generator): pick a model the organisation
 * allows, reserve the user's image limit, generate, and write the usage rows.
 *
 * The usage row is what the limit counts (source `image_generation`, one row
 * per image) and what the usage pages price. An Azure image is priced at what
 * the admin entered for its deployment (without that price the tokens the API
 * reported are rated like any other call); a Google image at Google's list
 * price per image (GOOGLE_IMAGE_PRICES).
 *
 * The model the caller names (a short key from ./imageModelKeys.mts, or a
 * configured id) is only a wish: a model the organisation does not allow, or
 * one that is not configured, becomes the organisation's default, with a log
 * line. The limit is reserved before generating (core/entitlements/imageQuota.mts
 * reserveImages), so the calls of one round cannot all pass on the same count.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

type Backend = import('./imageModels.mts').ImageBackend;
const { usageLogFields } = nodeRequire('../providers/usageNormalizer') as typeof import('../providers/usageNormalizer.js');
type ImageUsage = { inputTokens: number; outputTokens: number; modality?: ReturnType<typeof usageLogFields>['modality'] };

interface ImageModels {
    resolveImageBackend: typeof import('./imageModels.mts').resolveImageBackend;
    IMAGE_PRICE_CURRENCY: string;
}
type ModelChoice = { key: string; id: string };
interface AllowedModels { allowedImageModels(orgId: string | null | undefined): Promise<ModelChoice[]> }
/** The used-up limit: which window, its size, and when it frees up (imageQuota.mts). */
export type ImageLimitReachedInfo = { window: string; limit: number; used: number; message: string; resetAt?: string | null };
/** What is left after a generation, in the tightest window; null when no limit applies. */
export type ImagesLeftInfo = { window: string; limit: number; left: number } | null;
interface ImageQuota {
    reserveImages(userId: string | null | undefined, requested: number):
        Promise<{ reservation: { granted: number; remaining: ImagesLeftInfo; release(): void } } | { reached: ImageLimitReachedInfo }>;
}
interface AzureImages {
    generateAzureImage(input: { endpoint: string; apiKey: string; deployment: string; model: string; prompt: string; aspectRatio?: string | null }):
        Promise<{ imageBase64: string; mimeType: string; usage: { inputTokens: number; outputTokens: number } | null }>;
}
interface GoogleAdapter {
    generateImage(apiKey: string, prompt: string, options: { model?: string; aspectRatio?: string; thinkingLevel?: string }):
        Promise<{ text: string | null; imageBase64: string | null; mimeType: string | null }>;
}
interface UsageStore { logUsage(entry: Record<string, unknown>): Promise<unknown> }
interface Log { warn(...args: unknown[]): void; info(...args: unknown[]): void; textForLog(text: string): string }

/**
 * The collaborators, resolved at call time. An object so a test can replace
 * one (the exports of an .mts module cannot be mocked in place).
 */
export const seams = {
    imageModels: () => nodeRequire('./imageModels.mts') as ImageModels,
    allowedModels: () => nodeRequire('./imageAllowedModels.mts') as AllowedModels,
    imageQuota: () => nodeRequire('../entitlements/imageQuota.mts') as ImageQuota,
    azureImages: () => nodeRequire('../providers/azureImages.mts') as AzureImages,
    openaiImages: () => nodeRequire('../providers/openaiImages.mts') as typeof import('../providers/openaiImages.mts'),
    providers: () => nodeRequire('../providers') as { googleAdapter: GoogleAdapter },
    usageStore: () => nodeRequire('../../stores/usageStore') as UsageStore,
};
const log = () => nodeRequire('../../telemetry/log') as Log;

/** Why an image was not generated; `message` is safe to show to the user. */
export class ImageGenerationError extends Error {
    code: 'not_configured' | 'limit_reached' | 'no_image' | 'provider_error';
    status: number;
    /** With limit_reached: the window, its size and when it frees up. */
    reached: ImageLimitReachedInfo | null;
    constructor(code: ImageGenerationError['code'], message: string, status: number, reached: ImageLimitReachedInfo | null = null) {
        super(message);
        this.name = 'ImageGenerationError';
        this.code = code;
        this.status = status;
        this.reached = reached;
    }
}

/** The shapes every backend can make; anything else becomes square. */
export const IMAGE_ASPECT_RATIOS = ['1:1', '16:9', '9:16', '4:3', '3:4'] as const;

export function normaliseAspectRatio(value: unknown): string {
    const text = typeof value === 'string' ? value.trim() : '';
    return (IMAGE_ASPECT_RATIOS as readonly string[]).includes(text) ? text : '1:1';
}

/**
 * Google's list price of one image (USD, at the default 1K/2K resolution).
 * The API reports no cost for an image, so the usage row carries this price.
 */
export const GOOGLE_IMAGE_PRICES: Readonly<Record<string, number>> = {
    'gemini-3.1-flash-image-preview': 0.067,
    'gemini-3-pro-image-preview': 0.134,
};
const GOOGLE_PRICE_CURRENCY = 'USD';

/** Who a generation is billed to: the fields of core/tools/mediaUsage.js. */
export interface ImageUsageFields {
    user_id: string | null;
    organization_id: string | null;
    agent_id: string | null;
    agent_name: string | null;
    conversation_id: string | null;
}

export interface GeneratedImage {
    imageBase64: string;
    mimeType: string;
    text: string | null;
    /** The model the image was made with (the model id, not an Azure deployment name). */
    model: string;
    provider: Backend['provider'];
}

async function logImageUsage(who: ImageUsageFields, backend: Backend, prompt: string, usage: ImageUsage | null) {
    const base = { ...who, model: backend.model, source: 'image_generation' };
    let entry: Record<string, unknown>;
    if (backend.provider !== 'google') {
        const tokens = usage || { inputTokens: 0, outputTokens: 0 };
        entry = {
            ...base,
            provider_type: backend.provider,
            prompt_tokens: tokens.inputTokens,
            completion_tokens: tokens.outputTokens,
            total_tokens: tokens.inputTokens + tokens.outputTokens,
            ...(tokens.modality ? { modality: tokens.modality } : {}),
            ...(backend.provider === 'azure' && backend.pricePerImage !== null
                ? { unit_cost: { amount: backend.pricePerImage, currency: seams.imageModels().IMAGE_PRICE_CURRENCY } }
                : {}),
        };
    } else {
        const price = Object.hasOwn(GOOGLE_IMAGE_PRICES, backend.model) ? GOOGLE_IMAGE_PRICES[backend.model] : null;
        entry = {
            ...base,
            provider_type: 'google',
            prompt_tokens: prompt.length, completion_tokens: 0, total_tokens: prompt.length,
            ...(price !== null ? { unit_cost: { amount: price, currency: GOOGLE_PRICE_CURRENCY } } : {}),
        };
    }
    try {
        await seams.usageStore().logUsage(entry);
    } catch (e) {
        log().warn('[ImageGen] Failed to log usage:', e instanceof Error ? e.message : String(e));
    }
}

type ImageOut = { imageBase64: string; mimeType: string; text: string | null };
type Generated = { image: ImageOut; usage: ImageUsage | null };

/** One image from an Azure deployment; its failures as ImageGenerationError (502). */
async function generateOnAzure(backend: Extract<Backend, { provider: 'azure' }>, prompt: string, aspectRatio: string): Promise<Generated> {
    let result;
    try {
        result = await seams.azureImages().generateAzureImage({
            endpoint: backend.endpoint, apiKey: backend.apiKey, deployment: backend.deployment,
            model: backend.model, prompt, aspectRatio,
        });
    } catch (e) {
        const known = e instanceof Error && e.name === 'AzureImageError';
        if (!known) log().warn('[ImageGen] Azure image generation failed:', e instanceof Error ? e.message : String(e));
        throw new ImageGenerationError(
            known && (e as { code?: string }).code === 'no_image' ? 'no_image' : 'provider_error',
            known ? (e as Error).message : 'Image generation failed. Try again.',
            502,
        );
    }
    return { image: { imageBase64: result.imageBase64, mimeType: result.mimeType, text: null }, usage: result.usage };
}

/** One image from Google; no image in the answer is an ImageGenerationError (502). */
async function generateOnGoogle(backend: Extract<Backend, { provider: 'google' }>, prompt: string, aspectRatio: string, thinkingLevel?: string): Promise<Generated> {
    const result = await seams.providers().googleAdapter.generateImage(backend.apiKey, prompt, {
        aspectRatio, model: backend.model, ...(thinkingLevel ? { thinkingLevel } : {}),
    });
    if (!result?.imageBase64) {
        throw new ImageGenerationError('no_image', 'No image was generated. Try a different prompt.', 502);
    }
    return { image: { imageBase64: result.imageBase64, mimeType: result.mimeType || 'image/png', text: result.text ?? null }, usage: null };
}

async function generateOnOpenAI(backend: Extract<Backend, { provider: 'openai' }>, prompt: string, aspectRatio: string): Promise<Generated> {
    let result;
    try {
        result = await seams.openaiImages().generateOpenAIImage(backend.apiKey, {
            model: backend.model, prompt, aspectRatio, euResidency: backend.euResidency,
        });
    } catch (error) {
        const status = (error as { status?: number } | null)?.status;
        log().warn('[ImageGen] OpenAI image generation failed', { status });
        throw new ImageGenerationError('provider_error', 'OpenAI could not generate the image. Try again or check the provider configuration.', 502);
    }
    const imageBase64 = result.data?.[0]?.b64_json;
    if (!imageBase64) throw new ImageGenerationError('no_image', 'No image was generated. Try a different prompt.', 502);
    const tokens = usageLogFields(result.usage, 'openai');
    return {
        image: { imageBase64, mimeType: 'image/png', text: null },
        usage: { inputTokens: tokens.prompt_tokens, outputTokens: tokens.completion_tokens, modality: tokens.modality },
    };
}

function generateOnBackend(backend: Backend, prompt: string, aspectRatio: string, thinkingLevel?: string): Promise<Generated> {
    switch (backend.provider) {
        case 'azure': return generateOnAzure(backend, prompt, aspectRatio);
        case 'openai': return generateOnOpenAI(backend, prompt, aspectRatio);
        case 'google': return generateOnGoogle(backend, prompt, aspectRatio, thinkingLevel);
    }
}

/**
 * The configured id the request may use: the wished model when the
 * organisation allows it, else the organisation's default (its first allowed
 * model). null when the organisation may use none.
 */
async function pickModel(wish: string | null | undefined, orgId: string | null): Promise<string | null> {
    const allowed = await seams.allowedModels().allowedImageModels(orgId);
    if (allowed.length === 0) return null;
    const text = typeof wish === 'string' ? wish.trim() : '';
    const hit = text ? (allowed.find((c) => c.key === text.toLowerCase()) || allowed.find((c) => c.id === text)) : undefined;
    if (text && !hit) log().info(`[ImageGen] model "${text.slice(0, 80)}" is not one this organisation allows; using its default`);
    return (hit || allowed[0]).id;
}

const NOT_CONFIGURED = 'Image generation is not configured. An administrator can add an OpenAI or Google API key, or an Azure image deployment in Admin → AI configuration → Providers.';

export interface ImageRequest {
    prompt: string;
    aspectRatio?: string | null;
    /** A short key or a configured id; the organisation's default when absent or not allowed. */
    model?: string | null;
    thinkingLevel?: string;
    who: ImageUsageFields;
}

/**
 * Generate up to `count` images for a user in one call (one reservation for
 * all of them). `count` is cut to what the user's limit leaves.
 * Throws ImageGenerationError: nothing configured (503), the user's image
 * limit is used up (429, with `reached`), the provider failed or produced no
 * image (502; the images made before it are lost with it).
 */
export async function generateImages(input: ImageRequest & { count?: number }): Promise<{ images: GeneratedImage[]; remaining: ImagesLeftInfo }> {
    const modelId = await pickModel(input.model, input.who.organization_id);
    const backend = modelId ? await seams.imageModels().resolveImageBackend(modelId, { fallback: false }) : null;
    if (!backend) throw new ImageGenerationError('not_configured', NOT_CONFIGURED, 503);

    const asked = Math.max(1, Math.floor(Number(input.count) || 1));
    const reserved = await seams.imageQuota().reserveImages(input.who.user_id, asked);
    if ('reached' in reserved) throw new ImageGenerationError('limit_reached', reserved.reached.message, 429, reserved.reached);
    const { reservation } = reserved;

    const aspectRatio = normaliseAspectRatio(input.aspectRatio);
    log().info(`[ImageGen] ${backend.provider} ${backend.model} (${aspectRatio}) x${reservation.granted}: "${log().textForLog(input.prompt)}"`);
    try {
        const images: GeneratedImage[] = [];
        for (let i = 0; i < reservation.granted; i++) {
            const { image, usage } = await generateOnBackend(backend, input.prompt, aspectRatio, input.thinkingLevel);
            await logImageUsage(input.who, backend, input.prompt, usage);
            images.push({ ...image, model: backend.model, provider: backend.provider });
        }
        return { images, remaining: reservation.remaining };
    } finally {
        reservation.release();
    }
}

/**
 * Generate one image for a user.
 * Throws ImageGenerationError: nothing configured (503), the user's image
 * limit is used up (429), the provider failed or produced no image (502).
 */
export async function generateImage(input: ImageRequest): Promise<GeneratedImage> {
    const { images } = await generateImages({ ...input, count: 1 });
    return images[0];
}
