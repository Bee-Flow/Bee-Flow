import { createRequire } from 'node:module';
import { collectChatFiles, latestFiles, type ChatFile } from '../documents/chatFiles.mts';
import { assetIdOf, isOwnStorageKey } from '../../stores/imageAssets.mts';
import type { ImagePart } from '../documents/chatFiles.mts';
import { IMAGE_FILENAME_SCHEMA, imageFilename, imageFilenameFromKey, imageStem } from '../media/imageFilename.mts';
import { imageReviewUrl } from '../media/imageReview.mts';
import { CROP_PROPERTIES, cropImage, ImageCropError, inlineCropSource, readCropSource } from '../media/imageCrop.mts';

const nodeRequire = createRequire(import.meta.url);
export const CROP_IMAGE = 'crop_image';

export const CROP_IMAGE_TOOL = {
    type: 'function',
    function: {
        name: CROP_IMAGE,
        description: 'Crop an existing image locally and show the result in chat. Use this for crop, trim, square or reframe requests. If the composition matters and you have not seen the source, call view_image first, then choose the anchor or region based on what you see. Inspect the returned image before describing the result. Supply an aspect ratio or a percentage region. The original stays available. Use the filename when speaking to the user. Keep the ref in tool calls when reusing the result.',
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

const readableImages = (files: ChatFile[]): ChatFile[] =>
    files.filter((file) => file.kind === 'image' && file.state === 'readable');

async function readKey(key: string, userId: string): Promise<Buffer> {
    if (!isOwnStorageKey(key, userId)) throw new ImageCropError('This image is unavailable.');
    return readCropSource(await seams.storage().streamFile(key));
}

async function readAttachment(file: ChatFile, userId: string): Promise<Source> {
    if (file.inlineImage) return { bytes: inlineCropSource(file.inlineImage), filename: file.name };
    if (file.storageKey) return { bytes: await readKey(file.storageKey, userId), filename: file.name };
    throw new ImageCropError('This attachment does not contain a readable image.');
}

async function readAsset(asset: { storageKey: string; mimeType: string | null }, userId: string): Promise<Source> {
    return { bytes: await readKey(asset.storageKey, userId), filename: imageFilenameFromKey(asset.storageKey, asset.mimeType) };
}

async function namedImage(name: string, files: ChatFile[], userId: string, incognito: boolean): Promise<Source> {
    const file = files.find((entry) => entry.name.toLowerCase() === name.toLowerCase());
    if (file) return readAttachment(file, userId);
    const id = incognito ? null : assetIdOf(name);
    const asset = id && await seams.assets().get(id, userId);
    if (asset) return readAsset(asset, userId);
    throw new ImageCropError('This image is unavailable. Use an attached filename or a reference to one of your images.');
}

async function imageSource(image: unknown, userId: string, caller: Caller): Promise<Source> {
    const current = readableImages(collectChatFiles([{ attachments: caller.attachments }], userId));
    const earlier = caller.incognito ? [] : readableImages(caller.chatFiles ?? []);
    const files = latestFiles([...earlier, ...current]);
    if (typeof image === 'string' && image.trim()) return namedImage(image.trim(), files, userId, caller.incognito === true);
    if (current.length === 1) return readAttachment(current[0], userId);
    const conversationId = caller.conversationId || caller.convId;
    const shelf = conversationId && !caller.incognito ? await seams.assets().listForConversation(userId, conversationId, 2) : [];
    const otherImages = shelf.filter((asset) => !files.some((file) => file.storageKey === asset.storageKey));
    if (files.length === 1 && otherImages.length === 0) return readAttachment(files[0], userId);
    if (files.length === 0 && otherImages.length === 1) return readAsset(otherImages[0], userId);
    throw new ImageCropError('Choose an image by filename or asset reference, or attach a picture to crop.');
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
