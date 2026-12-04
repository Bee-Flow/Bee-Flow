import { createRequire } from 'node:module';
import type { ChatFile, ImagePart } from '../documents/chatFiles.mts';
import { resolveChatImage } from '../media/chatImageSource.mts';
import { IMAGE_FILENAME_SCHEMA, imageFilename, imageStem } from '../media/imageFilename.mts';
import { imageReviewUrl } from '../media/imageReview.mts';
import { CROP_PROPERTIES, cropImage, ImageCropError } from '../media/imageCrop.mts';

const nodeRequire = createRequire(import.meta.url);
export const CROP_IMAGE = 'crop_image';

export const CROP_IMAGE_TOOL = {
    type: 'function',
    function: {
        name: CROP_IMAGE,
        description: 'Crop an image of this chat locally, at full resolution and in its own format, and show the result in chat. A picture saved in Documents is changed with office_edit instead (its next version there). Use this for crop, trim, square or reframe requests. If the composition matters and you have not seen the source, call view_image first, then choose a region that holds all of what to keep. Inspect the returned image before describing the result. Supply an aspect ratio or a percentage region. The original stays available. Use the filename when speaking to the user. Keep the ref in tool calls when reusing the result. A change no tool here makes: say so in one sentence, no steps for other programs.',
        parameters: {
            type: 'object',
            properties: {
                image: { type: 'string', description: 'Image asset ref from a tool result or chat history, or the exact name of an attached image. Omit if the current message has one attached image, or if there is only one possible source in this conversation.' },
                ...CROP_PROPERTIES,
                filename: IMAGE_FILENAME_SCHEMA,
            },
        },
    },
};

type Caller = {
    userId?: string|null;
    orgId?: string|null;
    conversationId?: string|null;
    convId?: string|null;
    incognito?: boolean;
    attachments?: unknown;
    chatFiles?: ChatFile[];
};
type Args = { image?: unknown; filename?: unknown; aspect_ratio?: unknown; anchor?: unknown; region?: unknown };
type Source = { bytes: Buffer; filename: string };
type Send = (type: string, data: Record<string, unknown>) => void;

export const seams = {
    assets: () => (nodeRequire('../../stores/imageAssets.mts') as typeof import('../../stores/imageAssets.mts')).imageAssetStore(),
    storage: () => nodeRequire('../../stores/storageStore') as typeof import('../../stores/storageStore.js'),
    storeImage: () => (nodeRequire('./imageGenTool') as typeof import('./imageGenTool.js')).storeImage,
};

async function imageSource(image: unknown, userId: string, caller: Caller): Promise<Source> {
    const { bytes, filename } = await resolveChatImage(image, { ...caller, userId }, seams);
    return { bytes, filename };
}

export async function viewChatImage(args: { name?: unknown }, caller: Caller & { onViewImage?: (part: ImagePart, name: string) => void }) {
    if (!caller.userId || !caller.onViewImage) return { error: 'Visual inspection is unavailable with this model.' };
    try {
        const { bytes, filename } = await imageSource(args.name, caller.userId, caller);
        const url = await imageReviewUrl(bytes);
        const name = filename;
        caller.onViewImage({ type: 'image_url', image_url: { url, detail: 'auto' } }, name);
        return { shown: true, filename: name, note: 'Inspect the image in this turn’s visual context.' };
    } catch (e) {
        return { error: e instanceof ImageCropError ? e.message : 'This image could not be opened for visual inspection.' };
    }
}

export async function executeCropImage(args: Args, send: Send, caller: Caller) {
    const { userId } = caller;
    if (!userId) return { error: 'Sign in to crop an image.' };
    try {
        const source = await imageSource(args.image, userId, caller);
        const cropped = await cropImage(source.bytes, args);
        const filename = imageFilename(args.filename, cropped.mimeType, `${imageStem(source.filename) || 'image'}-cropped`);
        const imageBase64 = cropped.bytes.toString('base64');
        const { imageUrl, ref } = await seams.storeImage()(
            { imageBase64, mimeType: cropped.mimeType },
            { userId, orgId: caller.orgId || null, conversationId: caller.conversationId || caller.convId || null, incognito: caller.incognito === true, privateOnly: true, filename },
        );
        send('image', { data: imageBase64, mimeType: cropped.mimeType, filename, ...(imageUrl ? { url: imageUrl } : {}), ...(ref ? { ref } : {}) });
        return { filename, ref, imageUrl, width: cropped.width, height: cropped.height, message: ref ? 'The cropped image is already displayed in chat.' : 'The cropped image is displayed in chat without a reusable asset reference.' };
    } catch (e) {
        if (e instanceof ImageCropError) return { error: e.message };
        const { bestEffort } = nodeRequire('../../utils/bestEffort') as typeof import('../../utils/bestEffort.js');
        bestEffort('chat:crop-image', e);
        return { error: 'This image could not be read or cropped.' };
    }
}
