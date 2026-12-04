/**
 * The image a chat tool means, as bytes, read with the asking person's own access
 * (crop_image, view_image and office_edit use it):
 *
 *   1. an attached image by name (as attached, as the files list writes it, or without its
 *      extension when that names one picture): this turn's attachments and the conversation's
 *      earlier files (an earlier file only outside incognito); a storage key counts only under
 *      the person's own users/<id>/ prefix, else an inline data: URL; a picture from Documents is
 *      opened through its document's read rule (core/documents/libraryFileSource.mts), sealed or not;
 *   2. an asset ref ("asset:img_…", what generate_image and crop_image return), looked up
 *      among the person's own image assets (not in incognito);
 *   3. nothing named: the one image attached to this message, else the one image this
 *      conversation holds (files and its image shelf together), else a refusal.
 *
 *   resolveChatImage(ref, caller, sources?) -> { bytes, filename, mimeType }
 *
 * Bytes are read with the crop source caps (core/media/imageCrop.mts). Failures throw
 * ImageCropError with a sentence for the model.
 */
import { createRequire } from 'node:module';
import { collectChatFiles, latestFiles, type ChatFile } from '../documents/chatFiles.mts';
import { assetIdOf, isOwnStorageKey } from '../../stores/imageAssets.mts';
import { imageFilenameFromKey } from './imageFilename.mts';
import { ImageCropError, inlineCropSource, MAX_CROP_INPUT_BYTES, readCropSource } from './imageCrop.mts';
import { isLibraryFileKey, readLibraryKey } from '../documents/libraryFileSource.mts';

const nodeRequire = createRequire(import.meta.url);

export interface ImageCaller {
    userId?: string | null;
    conversationId?: string | null;
    convId?: string | null;
    incognito?: boolean;
    attachments?: unknown;
    chatFiles?: ChatFile[];
}

interface StoredAsset { storageKey: string; mimeType: string | null }

/** Where images come from; tests pass their own. */
export interface ImageSources {
    assets(): {
        get(id: string, userId: string): Promise<StoredAsset | null>;
        listForConversation(userId: string, conversationId: string, limit: number): Promise<StoredAsset[]>;
    };
    storage(): { streamFile(key: string): Promise<{ stream: import('node:stream').Readable; contentLength?: number }> };
}

export const imageSources: ImageSources = {
    assets: () => (nodeRequire('../../stores/imageAssets.mts') as typeof import('../../stores/imageAssets.mts')).imageAssetStore(),
    storage: () => nodeRequire('../../stores/storageStore') as ReturnType<ImageSources['storage']>,
};

export interface ChatImage { bytes: Buffer; filename: string; mimeType: string }

/** The type of image bytes by their signature ('' when not a known picture format). */
export function sniffImageType(bytes: Buffer): string {
    if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
    if (bytes.length >= 12 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
    if (bytes.length >= 6 && bytes.toString('latin1', 0, 4) === 'GIF8') return 'image/gif';
    return '';
}

const readableImages = (files: ChatFile[]): ChatFile[] => files.filter((file) => file.kind === 'image' && file.state === 'readable');

/** The bytes of a library picture's version, sealed or not, for a reader of its document (the cap is on the stored size). */
async function readLibraryPicture(key: string, userId: string): Promise<Buffer> {
    const read = await readLibraryKey(key, userId, MAX_CROP_INPUT_BYTES + 64);
    if ('error' in read) throw new ImageCropError(read.error);
    return read.file.bytes;
}

async function readKey(key: string, userId: string, sources: ImageSources): Promise<Buffer> {
    if (isLibraryFileKey(key)) return readLibraryPicture(key, userId);
    if (!isOwnStorageKey(key, userId)) throw new ImageCropError('This image is unavailable.');
    return readCropSource(await sources.storage().streamFile(key));
}

function withType(bytes: Buffer, filename: string, stored?: string | null): ChatImage {
    return { bytes, filename, mimeType: sniffImageType(bytes) || stored || 'application/octet-stream' };
}

async function readAttachment(file: ChatFile, userId: string, sources: ImageSources): Promise<ChatImage> {
    if (file.inlineImage) return withType(inlineCropSource(file.inlineImage), file.name);
    if (file.storageKey) return withType(await readKey(file.storageKey, userId, sources), file.name);
    throw new ImageCropError('This attachment does not contain a readable image.');
}

async function readAsset(asset: StoredAsset, userId: string, sources: ImageSources): Promise<ChatImage> {
    return withType(await readKey(asset.storageKey, userId, sources), imageFilenameFromKey(asset.storageKey, asset.mimeType), asset.mimeType);
}

const stem = (name: string): string => {
    const dot = name.lastIndexOf('.');
    return (dot > 0 ? name.slice(0, dot) : name).toLowerCase();
};

/**
 * The attached picture a name means: the exact name, else the name as the files list writes it ("logo.png (this
 * message)", quoted), else the one picture whose name without its extension is the given one ("logo").
 */
export function findNamedImage(raw: string, files: readonly ChatFile[]): ChatFile | null {
    const name = raw.split(' (this message)')[0]?.trim().split('"').join('').toLowerCase() ?? '';
    const exact = [...files].reverse().find((entry) => entry.name.toLowerCase() === name);
    if (exact) return exact;
    const byStem = files.filter((entry) => stem(entry.name) === stem(name));
    return new Set(byStem.map((f) => f.name.toLowerCase())).size === 1 ? byStem[byStem.length - 1] as ChatFile : null;
}

async function namedImage(name: string, files: ChatFile[], userId: string, incognito: boolean, sources: ImageSources): Promise<ChatImage> {
    const file = findNamedImage(name, files);
    if (file) return readAttachment(file, userId, sources);
    const id = incognito ? null : assetIdOf(name);
    const asset = id && await sources.assets().get(id, userId);
    if (asset) return readAsset(asset, userId, sources);
    throw new ImageCropError('This image is unavailable. Use an attached filename or a reference to one of your images.');
}

/** The image `ref` names for this caller (see the header); throws ImageCropError. */
export async function resolveChatImage(ref: unknown, caller: ImageCaller & { userId: string }, sources: ImageSources = imageSources, options: { missing?: string } = {}): Promise<ChatImage> {
    const { userId } = caller;
    const current = readableImages(collectChatFiles([{ attachments: caller.attachments }], userId));
    const earlier = caller.incognito ? [] : readableImages(caller.chatFiles ?? []);
    const files = latestFiles([...earlier, ...current]);
    if (typeof ref === 'string' && ref.trim()) return namedImage(ref.trim(), files, userId, caller.incognito === true, sources);
    if (current.length === 1) return readAttachment(current[0] as ChatFile, userId, sources);
    const only = await onlyImage(caller, files, sources);
    if (only) return only;
    throw new ImageCropError(options.missing ?? 'Choose an image by filename or asset reference, or attach a picture to crop.');
}

/** The one image of the conversation (its files and its image shelf together), or null when there is not exactly one. */
async function onlyImage(caller: ImageCaller & { userId: string }, files: ChatFile[], sources: ImageSources): Promise<ChatImage | null> {
    const conversationId = caller.conversationId || caller.convId;
    const shelf = conversationId && !caller.incognito ? await sources.assets().listForConversation(caller.userId, conversationId, 2) : [];
    const otherImages = shelf.filter((asset) => !files.some((file) => file.storageKey === asset.storageKey));
    if (files.length === 1 && otherImages.length === 0) return readAttachment(files[0] as ChatFile, caller.userId, sources);
    if (files.length === 0 && otherImages.length === 1) return readAsset(otherImages[0] as StoredAsset, caller.userId, sources);
    return null;
}
