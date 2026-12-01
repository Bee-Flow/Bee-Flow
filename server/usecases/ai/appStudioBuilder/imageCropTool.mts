import { createRequire } from 'node:module';
import { ASSET_LIMITS, assetIdOf } from '../../../appStudio/appAssets.mts';
import { getAssetRow, listAssetRows, openAsset, storeAsset, type AssetApp } from '../../../appStudio/appAssetStore.mts';
import { IMAGE_FILENAME_SCHEMA, imageFilename } from '../../../core/media/imageFilename.mts';
import { imageReviewUrl, type ReviewQueue } from '../../../core/media/imageReview.mts';
import { reviewAppOutput } from './imageReview.mts';
import { CROP_PROPERTIES, cropImage, ImageCropError, inlineCropSource, readCropSource } from '../../../core/media/imageCrop.mts';

const nodeRequire = createRequire(import.meta.url);
export const APP_CROP_IMAGE = 'app_crop_image';
export const APP_VIEW_IMAGE = 'app_view_image';

type Attachment = { dataUrl: string };
type Draft = { appId?: string|null; userId?: string|null; def?: unknown };
type CropArgs = Parameters<typeof cropImage>[1] & { image?: unknown; filename?: unknown };

export const seams = {
    apps: () => nodeRequire('../../../stores/studioAppStore') as { getStudioApp(id: string): Promise<AssetApp|null> },
    assets: () => ({ getAssetRow, listAssetRows, openAsset, storeAsset }),
};

const IMAGE_SOURCE = { type: 'string', description: 'A canvas component ID, an asset:<id> in this app (also listed by app_list_assets), or attachment:1, attachment:2, etc. for an image attached to the current message. Omit when there is exactly one attached image, or one app image and no attachments.' };

export function prepareAppViewTool(draft: Draft, attachments: Attachment[], reviews: ReviewQueue) {
    return {
        schema: {
            type: 'function',
            function: {
                name: APP_VIEW_IMAGE,
                description: 'Inspect an existing app image when its content or composition matters. Before cropping, inspect an unseen source if you need to decide what to keep. This brings a visual preview into the next round without editing the app.',
                parameters: { type: 'object', properties: { image: IMAGE_SOURCE } },
            },
        },
        execute: (args: CropArgs) => viewAppImage(draft, attachments, args.image, reviews),
    };
}

export function prepareAppCropTool(draft: Draft, attachments: Attachment[], reviews?: ReviewQueue) {
    return {
        schema: {
            type: 'function',
            function: {
                name: APP_CROP_IMAGE,
                description: 'Crop an existing image and save the result as an app asset. Use for crop, trim, square or reframe requests. When composition matters and the source is unseen, use app_view_image first if available. Inspect the visual preview of every crop before placing it or replying. For an image on the canvas, pass its component ID and then use app_update_component with the same id to replace its image reference with the returned ref. Use an explicit asset reference to target a background when a component has both a source image and a background. To place a new image, use the result in image props.src, supported style.backgroundImage, or design.logoUrl. Tell the user the filename when referring to the output. The original file stays available. For a new app, call app_set_meta first.',
                parameters: {
                    type: 'object',
                    properties: {
                        image: IMAGE_SOURCE,
                        ...CROP_PROPERTIES,
                    filename: IMAGE_FILENAME_SCHEMA,
                    },
                },
            },
        },
        execute: (args: CropArgs) => cropAppImage(draft, attachments, args, reviews),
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

async function sourceBytes(app: AssetApp | null, draft: Draft, attachments: Attachment[], image: unknown): Promise<Buffer> {
    const source = typeof image === 'string' ? image.trim() : '';
    if (!source && attachments.length === 1) return inlineCropSource(attachments[0].dataUrl);
    if (source.startsWith('attachment:')) {
        const attachment = attachments.find((_, index) => source === `attachment:${index + 1}`);
        if (!attachment) throw new ImageCropError('Choose an attachment from this message.');
        return inlineCropSource(attachment.dataUrl);
    }
    if (!app) throw new ImageCropError('Choose an attachment from this message or save the app first.');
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

async function viewAppImage(draft: Draft, attachments: Attachment[], image: unknown, reviews: ReviewQueue) {
    try {
        const app = draft.appId ? await seams.apps().getStudioApp(draft.appId) : null;
        if (draft.appId && (!app || app.userId !== draft.userId)) return { error: 'This image is unavailable in this app.' };
        const bytes = await sourceBytes(app, draft, attachments, image);
        const dataUrl = await imageReviewUrl(bytes);
        const label = typeof image === 'string' && image ? image : 'Selected app image';
        reviews.push({ dataUrl, label: `[App image for inspection: ${label}]` });
        return { shown: true, note: 'Inspect the visual preview in the next message.' };
    } catch (e) {
        return { error: e instanceof ImageCropError ? e.message : 'This image could not be opened for visual inspection.' };
    }
}

async function cropAppImage(draft: Draft, attachments: Attachment[], args: CropArgs, reviews?: ReviewQueue) {
    if (!draft.appId) return { error: 'Name and save this app with app_set_meta before cropping an image.' };
    const { HttpError } = nodeRequire('../../../core/http/errors') as typeof import('../../../core/http/errors.js');
    try {
        const app = await seams.apps().getStudioApp(draft.appId);
        if (!app || app.userId !== draft.userId) return { error: 'Only the app owner can crop images for this app.' };
        const result = await cropImage(await sourceBytes(app, draft, attachments, args.image), args);
        if (result.bytes.length > ASSET_LIMITS.MAX_ASSET_BYTES) return { error: 'The cropped image exceeds the app file size limit.' };
        const asset = await seams.assets().storeAsset(app, result.bytes, result.mimeType);
        const filename = imageFilename(args.filename, result.mimeType, 'cropped-image');
        return { ref: asset.ref, filename, width: result.width, height: result.height, visualReview: await reviewAppOutput(reviews, result.bytes, filename, 'cropped') };
    } catch (e) {
        if (e instanceof ImageCropError || e instanceof HttpError) return { error: e.message };
        const { bestEffort } = nodeRequire('../../../utils/bestEffort') as typeof import('../../../utils/bestEffort.js');
        bestEffort('AppStudioBuilder:crop-image', e);
        return { error: 'The image could not be cropped and saved to the app.' };
    }
}
