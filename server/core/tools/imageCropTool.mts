import { createRequire } from 'node:module';
import { collectChatFiles, latestFiles, type ChatFile } from '../documents/chatFiles.mts';
import { assetIdOf, isOwnStorageKey } from '../../stores/imageAssets.mts';
import { CROP_PROPERTIES, cropImage, ImageCropError, inlineCropSource, readCropSource } from '../media/imageCrop.mts';

const nodeRequire = createRequire(import.meta.url);
export const CROP_IMAGE = 'crop_image';

export const CROP_IMAGE_TOOL = {
    type: 'function',
    function: {
        name: CROP_IMAGE,
        description: 'Crop an existing image locally and show the result in chat. Use this for crop, trim, square or reframe requests. Supply an aspect ratio or a percentage region. The original stays available. The result can be reused by its ref.',
        parameters: {
            type: 'object',
            properties: {
                image: { type: 'string', description: 'Image asset ref from a tool result or chat history, or the exact name of an attached image. Omit if the current message has one attached image, or if there is only one possible source in this conversation.' },
                ...CROP_PROPERTIES,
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
type Args = { image?: unknown; aspect_ratio?: unknown; anchor?: unknown; region?: unknown };
type Send = (type: string, data: Record<string, unknown>) => void;

export const seams = {
    assets: () => (nodeRequire('../../stores/imageAssets.mts') as typeof import('../../stores/imageAssets.mts')).imageAssetStore(),
    storage: () => nodeRequire('../../stores/storageStore') as typeof import('../../stores/storageStore.js'),
    storeImage: () => (nodeRequire('./imageGenTool') as typeof import('./imageGenTool.js')).storeImage,
};

const readableImages = (files: ChatFile[]): ChatFile[] =>
    files.filter((file) => file.kind === 'image' && file.state === 'readable');

async function readKey(key: string, userId: string): Promise<Buffer> {
    if (!isOwnStorageKey(key, userId)) throw new ImageCropError('This image is unavailable.');
    return readCropSource(await seams.storage().streamFile(key));
}

async function readAttachment(file: ChatFile, userId: string): Promise<Buffer> {
    if (file.inlineImage) return inlineCropSource(file.inlineImage);
    if (file.storageKey) return readKey(file.storageKey, userId);
    throw new ImageCropError('This attachment does not contain a readable image.');
}

async function namedImage(name: string, files: ChatFile[], userId: string, incognito: boolean): Promise<Buffer> {
    const file = files.find((entry) => entry.name.toLowerCase() === name.toLowerCase());
    if (file) return readAttachment(file, userId);
    const id = incognito ? null : assetIdOf(name);
    const asset = id && await seams.assets().get(id, userId);
    if (asset) return readKey(asset.storageKey, userId);
    throw new ImageCropError('This image is unavailable. Use an attached filename or a reference to one of your images.');
}

async function imageSource(image: unknown, userId: string, caller: Caller): Promise<Buffer> {
    const current = readableImages(collectChatFiles([{ attachments: caller.attachments }], userId));
    const earlier = caller.incognito ? [] : readableImages(caller.chatFiles ?? []);
    const files = latestFiles([...earlier, ...current]);
    if (typeof image === 'string' && image.trim()) return namedImage(image.trim(), files, userId, caller.incognito === true);
    if (current.length === 1) return readAttachment(current[0], userId);
    const conversationId = caller.conversationId || caller.convId;
    const shelf = conversationId && !caller.incognito ? await seams.assets().listForConversation(userId, conversationId, 2) : [];
    const otherImages = shelf.filter((asset) => !files.some((file) => file.storageKey === asset.storageKey));
    if (files.length === 1 && otherImages.length === 0) return readAttachment(files[0], userId);
    if (files.length === 0 && otherImages.length === 1) return readKey(otherImages[0].storageKey, userId);
    throw new ImageCropError('Choose an image by filename or asset reference, or attach a picture to crop.');
}

export async function executeCropImage(args: Args, send: Send, caller: Caller) {
    const { userId } = caller;
    if (!userId) return { error: 'Sign in to crop an image.' };
    try {
        const source = await imageSource(args.image, userId, caller);
        const cropped = await cropImage(source, args);
        const imageBase64 = cropped.bytes.toString('base64');
        const { imageUrl, ref } = await seams.storeImage()(
            { imageBase64, mimeType: cropped.mimeType },
            { userId, orgId: caller.orgId || null, conversationId: caller.conversationId || caller.convId || null, incognito: caller.incognito === true, privateOnly: true },
        );
        send('image', { data: imageBase64, mimeType: cropped.mimeType, ...(imageUrl ? { url: imageUrl } : {}), ...(ref ? { ref } : {}) });
        return { ref, imageUrl, width: cropped.width, height: cropped.height, message: ref ? 'The cropped image is already displayed in chat.' : 'The cropped image is displayed in chat without a reusable asset reference.' };
    } catch (e) {
        if (e instanceof ImageCropError) return { error: e.message };
        const { bestEffort } = nodeRequire('../../utils/bestEffort') as typeof import('../../utils/bestEffort.js');
        bestEffort('chat:crop-image', e);
        return { error: 'This image could not be read or cropped.' };
    }
}
