/**
 * The part of sharp the document code uses (pictures taken out of Office files and PDFs, metadata
 * stripped from pictures in a package), as a local shape: the frontend typecheck follows server
 * test imports without installing server dependencies, so these files name no package type
 * (core/media/imageCrop.mts does the same).
 */
import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export interface SharpInfo { width: number; height: number; channels: number }

export interface SharpPipeline {
    metadata(): Promise<{ width?: number; height?: number }>;
    resize(options: { width: number; height: number; fit: 'inside'; withoutEnlargement: boolean }): SharpPipeline;
    rotate(): SharpPipeline;
    ensureAlpha(): SharpPipeline;
    removeAlpha(): SharpPipeline;
    raw(): SharpPipeline;
    keepIccProfile(): SharpPipeline;
    withExif(exif: { IFD0: Record<string, string> }): SharpPipeline;
    jpeg(options: { quality: number }): SharpPipeline;
    png(): SharpPipeline;
    tiff(options: { compression: 'lzw' }): SharpPipeline;
    toBuffer(): Promise<Buffer>;
    toBuffer(options: { resolveWithObject: true }): Promise<{ data: Buffer; info: SharpInfo }>;
}

export interface SharpOptions {
    limitInputPixels?: number | false;
    failOn?: 'none';
    raw?: { width: number; height: number; channels: 4 };
}

export type Sharp = (input: Buffer, options?: SharpOptions) => SharpPipeline;

/** sharp, loaded when a picture is first worked on. */
export function loadSharp(): Sharp {
    return nodeRequire('sharp') as Sharp;
}
