/**
 * A generated avatar for the signed-in person (Settings → Account).
 * Mounted at /ai by routes/ai.js.
 *
 *   POST /avatar/generate   { style, description? } → { image: 'data:image/png;base64,…' }
 *
 * The route makes a preview only: nothing is stored. The person keeps it with
 * the picker's "Use this", which saves it through POST /auth/update-profile
 * like an uploaded photo (avatarType 'url').
 *
 * Who may: the same check the chat's image tool passes (the organisation and
 * group allow the image-gen app, and the organisation may use an image model),
 * read on the server for every request. The image goes through the shared
 * image service (core/media/imageGeneration.mts), so it counts against the
 * person's image limit and is written to usage like any other image.
 *
 * What goes to the image model: a fixed avatar prompt in the chosen style and,
 * as the subject, only what the person typed. No name, e-mail address or other
 * account data is added. The typed text passes the organisation's Privacy
 * Shield rules for outside tools first (the same check as generate_image).
 *
 * Collaborators are parameters with real defaults: a test passes fakes.
 */

import { createRequire } from 'node:module';
import type { Request, RequestHandler, Router } from 'express';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const { HttpError } = nodeRequire('../../core/http/errors.js') as { HttpError: new (status: number, code: string, message: string) => Error };
const { validate } = nodeRequire('../../core/http/validate.js') as { validate: (schemas: Record<string, unknown>) => RequestHandler };
const { z } = nodeRequire('../../utils/zod') as { z: typeof import('zod').z };
const { sanitizeUnicode } = nodeRequire('../../utils/unicodeSanitizer') as { sanitizeUnicode(text: string): { clean: string } };
const { mediaUsageFields } = nodeRequire('../../core/tools/mediaUsage') as { mediaUsageFields(req: unknown, caller: { userId: string; orgId: string | null }): Who };

export const AVATAR_STYLES = ['illustration', 'pixel', 'watercolour', '3d', 'line'] as const;
export type AvatarStyle = typeof AVATAR_STYLES[number];

const STYLE_TEXT: Record<AvatarStyle, string> = {
    illustration: 'a friendly flat digital illustration with soft shading and warm colours',
    pixel: 'pixel art in a retro video game style, with crisp, clearly visible pixels',
    watercolour: 'a soft watercolour painting with gentle washes of colour',
    '3d': 'a cute 3D-rendered character with soft studio lighting and smooth, clay-like materials',
    line: 'a minimal line drawing with clean, even lines and a single accent colour',
};

const DEFAULT_SUBJECT = 'a friendly, cheerful character with a warm smile, neutral and suitable for a work profile';

export const AVATAR_DESCRIPTION_MAX = 300;
/** The side of the stored square, in pixels. */
export const AVATAR_SIDE = 256;

/**
 * The prompt for the image model: the avatar frame in the chosen style, with
 * the person's own text as the subject (or a neutral default without it).
 */
export function buildAvatarPrompt(style: AvatarStyle, description?: string | null): string {
    const subject = typeof description === 'string' && description.trim() ? description.trim() : DEFAULT_SUBJECT;
    return [
        `A profile picture (avatar) made as ${STYLE_TEXT[style]}.`,
        `Subject: ${subject}.`,
        'Square image with the subject centred and filling most of the frame, on a plain, single-colour background.',
        'No text, letters, numbers, logos or watermarks.',
        'Simple, bold shapes that still read clearly when shown small inside a circle.',
    ].join(' ');
}

const STYLE_REFUSAL = `A style is one of: ${AVATAR_STYLES.join(', ')}.`;
const DESCRIPTION_TEXT = 'A description is text.';
const GenerateBody = z.object({
    style: z.enum(AVATAR_STYLES, { error: () => STYLE_REFUSAL }),
    description: z.string({ error: DESCRIPTION_TEXT }).trim()
        .max(AVATAR_DESCRIPTION_MAX, `A description is at most ${AVATAR_DESCRIPTION_MAX} characters.`).optional(),
}).strict();

type Who = { user_id: string | null; organization_id: string | null; agent_id: string | null; agent_name: string | null; conversation_id: string | null };

export interface AvatarGenerateDeps {
    /** May this person generate images, and for which organisation. */
    imageAccess: (userId: string, req: Request) => Promise<{ allowed: boolean; orgId: string | null }>;
    /** True when the organisation's Privacy Shield refuses this text for an outside tool. */
    shieldRefuses: (text: string, who: { userId: string; orgId: string | null }) => Promise<boolean>;
    generate: (input: { prompt: string; aspectRatio: string; who: Who }) => Promise<{ imageBase64: string; mimeType: string }>;
    /** The image as a small square PNG. */
    toAvatar: (bytes: Buffer) => Promise<Buffer>;
}

const UNAVAILABLE = 'Image generation is not available for your account.';
const FAILED = 'The avatar could not be made. Try again in a moment.';

/** An ImageGenerationError (core/media/imageGeneration.mts) as the error this route answers. */
function refusalOf(err: unknown): Error | null {
    const e = err as { name?: string; code?: string; message?: string } | null;
    if (!e || e.name !== 'ImageGenerationError') return null;
    if (e.code === 'not_configured') return new HttpError(403, 'avatar_generation_unavailable', UNAVAILABLE);
    if (e.code === 'limit_reached') return new HttpError(429, 'avatar_limit_reached', e.message || 'You have reached your image limit.');
    return new HttpError(502, 'avatar_generation_failed', FAILED);
}

/** The image cut to a centred square of AVATAR_SIDE pixels, as PNG. */
export async function squareAvatarPng(bytes: Buffer): Promise<Buffer> {
    const { openRaster } = nodeRequire('../../core/media/imageCrop.mts') as {
        openRaster(b: Buffer): { resize(o: Record<string, unknown>): { png(): { toBuffer(): Promise<Buffer> } } };
    };
    return openRaster(bytes).resize({ width: AVATAR_SIDE, height: AVATAR_SIDE, fit: 'cover' }).png().toBuffer();
}

function defaults(): AvatarGenerateDeps {
    return {
        imageAccess: async (userId, req) => {
            const { resolveRuntimeAppGate } = nodeRequire('../../core/integrations/integrationTools') as {
                resolveRuntimeAppGate: (o: { userId: string; session: unknown; isAdmin: boolean }) => Promise<{ isAppOn(id: string): boolean; userOrgId: string | null }>;
            };
            const session = (req as unknown as { session?: { isAdmin?: boolean } }).session;
            const gate = await resolveRuntimeAppGate({ userId, session, isAdmin: session?.isAdmin === true });
            const orgId = gate.userOrgId === '__system__' ? null : gate.userOrgId;
            if (!gate.isAppOn('image-gen')) return { allowed: false, orgId };
            const { allowedImageModels } = nodeRequire('../../core/media/imageAllowedModels.mts') as { allowedImageModels(o: string | null): Promise<unknown[]> };
            return { allowed: (await allowedImageModels(orgId)).length > 0, orgId };
        },
        shieldRefuses: async (text, { userId, orgId }) => {
            const { resolveShieldFor } = nodeRequire('../../core/privacy/orgShield') as { resolveShieldFor(o: { orgId: string | null; userId: string }): Promise<unknown> };
            const { refuseToolCall } = nodeRequire('../../core/privacy/toolPiiGate') as {
                refuseToolCall(o: { toolName: string; args: unknown; shield: unknown; tag?: string }): Promise<unknown>;
            };
            const shield = await resolveShieldFor({ orgId, userId });
            return !!(await refuseToolCall({ toolName: 'generate_image', args: { prompt: text }, shield, tag: 'AvatarGenerate' }));
        },
        generate: (input) => (nodeRequire('../../core/media/imageGeneration.mts') as typeof import('../../core/media/imageGeneration.mts')).generateImage(input),
        toAvatar: squareAvatarPng,
    };
}

export function createAvatarGenerateRouter(overrides: Partial<AvatarGenerateDeps> & { requireAuth?: RequestHandler } = {}): Router {
    const router = express.Router();
    let resolved: AvatarGenerateDeps | null = null;
    const deps = (): AvatarGenerateDeps => (resolved ??= { ...defaults(), ...overrides });
    // The tagged gate itself, so the route contract can read it.
    const auth = overrides.requireAuth ?? (nodeRequire('../../auth/permissions') as { requireAuth: RequestHandler }).requireAuth;
    const { spendLimiter } = nodeRequire('../../utils/perUserRateLimit') as {
        spendLimiter: (o: { env: string; fallback: number; name: string }) => RequestHandler;
    };
    // Generations per person per minute (AVATAR_GEN_RPM, 0 = no limit); the image limit applies as well.
    const limiter = spendLimiter({ env: 'AVATAR_GEN_RPM', fallback: 10, name: 'avatar-generate' });

    router.post('/avatar/generate', auth, limiter, validate({ body: GenerateBody }), async (req, res) => {
        const d = deps();
        const userId = (req as unknown as { session?: { user?: { id?: string } } }).session?.user?.id;
        if (!userId) throw new HttpError(401, 'unauthorized', 'Not authenticated');
        const { style, description } = req.body as import('zod').infer<typeof GenerateBody>;

        const { allowed, orgId } = await d.imageAccess(userId, req);
        if (!allowed) throw new HttpError(403, 'avatar_generation_unavailable', UNAVAILABLE);
        // Invisible and look-alike characters are taken out before the text is screened and sent.
        const own = typeof description === 'string' ? sanitizeUnicode(description).clean.trim() : '';
        if (own && await d.shieldRefuses(own, { userId, orgId })) {
            throw new HttpError(422, 'avatar_description_blocked', 'Your organisation does not allow this description to be sent to the image service.');
        }

        let image;
        try {
            image = await d.generate({
                prompt: buildAvatarPrompt(style, own),
                aspectRatio: '1:1',
                who: mediaUsageFields(req, { userId, orgId }),
            });
        } catch (err) {
            throw refusalOf(err) ?? err;
        }
        const png = await d.toAvatar(Buffer.from(image.imageBase64, 'base64'));
        res.json({ image: `data:image/png;base64,${png.toString('base64')}` });
    });
    return router;
}
