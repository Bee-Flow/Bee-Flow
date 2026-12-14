/** Hosted video reads are limited to the public OpenAI endpoint. No regional
 * fallback, URLs, filenames or file IDs supplied by the member are forwarded. */
import { toFile } from 'openai';
import type { Response } from 'express';
import { ASTRA } from '../../../core/providers/openaiAstra.mts';

export type VideoClient = {
    files: {
        create(data: {
            file: Awaited<ReturnType<typeof toFile>>;
            purpose: 'user_data';
            expires_after: { anchor: 'created_at'; seconds: number };
        }, options: { maxRetries: number }): Promise<{ id: string }>;
        delete(id: string): Promise<unknown>;
    };
};

type VideoContext = {
    adapter: { createClient?: (key: string, options: { baseUrl: string }) => VideoClient };
    modelId: string;
    config?: { providerType?: string; url?: string; apiKey?: string } | null;
    shield?: { enabled?: boolean } | null;
    res?: Response;
};

function isMP4(bytes: Buffer) {
    return bytes.length >= 12 && bytes.toString('latin1', 4, 8) === 'ftyp';
}

export async function uploadAstraVideo(bytes: Buffer, ctx: VideoContext, warn: (message: string) => void) {
    const { config, modelId, adapter, res, shield } = ctx;
    if (modelId !== ASTRA || config?.providerType !== 'openai' || shield?.enabled) return null;
    if (!res || res.destroyed || !config.apiKey || !adapter.createClient) return null;
    const baseUrl = (config.url || 'https://api.openai.com/v1').replace(/\/+$/, '');
    if (baseUrl !== 'https://api.openai.com/v1') return null;
    if (!isMP4(bytes)) return null;
    const client = adapter.createClient(config.apiKey, { baseUrl });
    const file = await toFile(bytes, 'clip.mp4', { type: 'video/mp4' });
    // Expiration covers process crashes and failed deletes. Disable upload retries
    // because a lost response could otherwise create multiple copies.
    const uploaded = await client.files.create({
        file, purpose: 'user_data', expires_after: { anchor: 'created_at', seconds: 86400 },
    }, { maxRetries: 0 });
    const remove = () => {
        void client.files.delete(uploaded.id).catch(() => warn('OpenAI video cleanup failed. File expiration remains active.'));
    };
    if (res.destroyed || res.writableEnded) {
        remove();
        return null;
    }
    res.once('close', remove);
    return { type: 'input_video_reference', execution: 'server', file_id: uploaded.id };
}
