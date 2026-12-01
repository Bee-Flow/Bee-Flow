import { createRequire } from 'node:module';
import { ASSET_LIMITS, assetIdOf } from '../../../appStudio/appAssets.mts';
import { getAssetRow, listAssetRows, openAsset, storeAsset, type AssetApp } from '../../../appStudio/appAssetStore.mts';
import { CROP_PROPERTIES, cropImage, ImageCropError, inlineCropSource, readCropSource } from '../../../core/media/imageCrop.mts';

const nodeRequire = createRequire(import.meta.url);
export const APP_CROP_IMAGE = 'app_crop_image';

type Attachment = { dataUrl: string };
type Draft = { appId?: string|null; userId?: string|null; def?: unknown };
type CropArgs = Parameters<typeof cropImage>[1] & { image?: unknown };

export const seams = {
    apps: () => nodeRequire('../../../stores/studioAppStore') as { getStudioApp(id: string): Promise<AssetApp|null> },
    assets: () => ({ getAssetRow, listAssetRows, openAsset, storeAsset }),
};

export function prepareAppCropTool(draft: Draft, attachments: Attachment[]) {
    return {
        schema: {
            type: 'function',
            function: {
                name: APP_CROP_IMAGE,
                description: 'Crop an existing image and save the result as an app asset. Use for crop, trim, square or reframe requests. For an image on the canvas, pass its component ID and then use app_update_component with the same id to replace its image reference with the returned ref. Use an explicit asset reference to target a background when a component has both a source image and a background. To place a new image, use the result in image props.src, supported style.backgroundImage, or design.logoUrl. The original file stays available. For a new app, call app_set_meta first.',
                parameters: {
                    type: 'object',
                    properties: {
                        image: { type: 'string', description: 'A canvas component ID, an asset:<id> in this app (also listed by app_list_assets), or attachment:1, attachment:2, etc. for an image attached to the current message. Omit when there is exactly one attached image, or one app image and no attachments.' },
                        ...CROP_PROPERTIES,
                    },
                },
            },
        },
        execute: (args: CropArgs) => cropAppImage(draft, attachments, args),
    };
}

function imageOfNode(draft: Draft, nodeId: string): unknown {
    if (!draft.def) return null;
    const { findNode } = nodeRequire('../../../appStudio/definitionOps') as {
        findNode(def: unknown, id: string): { node?: { props?: { src?: unknown; srcFrom?: { kind?: string; value?: unknown } }; style?: { backgroundImage?: unknown } } } | null;
    };
    const node = findNode(draft.def, nodeId)?.node;
    const binding = node?.props?.srcFrom;
    if (binding?.kind === 'static' && binding.value) return binding.value;
    if (binding && binding.kind !== 'static') return null;
    return node?.props?.src || node?.style?.backgroundImage;
}

async function sourceBytes(app: AssetApp, draft: Draft, attachments: Attachment[], image: unknown): Promise<Buffer> {
    const source = typeof image === 'string' ? image.trim() : '';
    if (!source && attachments.length === 1) return inlineCropSource(attachments[0].dataUrl);
    if (source.startsWith('attachment:')) {
        const attachment = attachments.find((_, index) => source === `attachment:${index + 1}`);
        if (!attachment) throw new ImageCropError('Choose an attachment from this message.');
        return inlineCropSource(attachment.dataUrl);
    }
    const id = assetIdOf(source) || (source ? assetIdOf(imageOfNode(draft, source)) : null);
    if (!id && (source || attachments.length)) throw new ImageCropError('Choose a component with an app image, an app asset reference, or an attachment from this message.');
    return appAssetBytes(app, id);
}

async function appAssetBytes(app: AssetApp, id: string | null): Promise<Buffer> {
    const assets = seams.assets();
    let row = id ? await assets.getAssetRow(app, id) : null;
    if (!id) {
        const images = (await assets.listAssetRows(app)).filter((file) => file.mimeType.startsWith('image/'));
        if (images.length !== 1) throw new ImageCropError('Choose an app image by its asset reference, or attach a picture.');
        [row] = images;
    }
    if (!row?.scanned || !row.mimeType.startsWith('image/')) throw new ImageCropError('This image is unavailable in this app.');
    const stored = await assets.openAsset(app, row);
    if (!stored) throw new ImageCropError('This image could not be read from storage.');
    return readCropSource(stored);
}

async function cropAppImage(draft: Draft, attachments: Attachment[], args: CropArgs) {
    if (!draft.appId) return { error: 'Name and save this app with app_set_meta before cropping an image.' };
    const { HttpError } = nodeRequire('../../../core/http/errors') as typeof import('../../../core/http/errors.js');
    try {
        const app = await seams.apps().getStudioApp(draft.appId);
        if (!app || app.userId !== draft.userId) return { error: 'Only the app owner can crop images for this app.' };
        const result = await cropImage(await sourceBytes(app, draft, attachments, args.image), args);
        if (result.bytes.length > ASSET_LIMITS.MAX_ASSET_BYTES) return { error: 'The cropped image exceeds the app file size limit.' };
        const asset = await seams.assets().storeAsset(app, result.bytes, result.mimeType);
        return { ref: asset.ref, width: result.width, height: result.height };
    } catch (e) {
        if (e instanceof ImageCropError || e instanceof HttpError) return { error: e.message };
        const { bestEffort } = nodeRequire('../../../utils/bestEffort') as typeof import('../../../utils/bestEffort.js');
        bestEffort('AppStudioBuilder:crop-image', e);
        return { error: 'The image could not be cropped and saved to the app.' };
    }
}
