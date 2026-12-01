/**
 * Short, stable names for the image models, as the AI and the admin page see
 * them. A deployment name (an Azure resource's own name) never leaves the
 * server: the model behind it gives the key and the description.
 *
 *   Google Flash Image  -> `fast`     (quick drafts)
 *   Google Pro Image    -> `quality`  (final visuals, slower)
 *   an Azure deployment -> the model's name in lower case (`gpt-image-1.5`),
 *                          with `-2`, `-3` when two deployments run the same model
 *
 * Pure: the list of configured models (imageModels.mts listImageModels) goes in.
 */

import type { ImageProvider } from './imageModels.mts';
export interface ConfiguredImageModel {
    /** The id the media layer resolves: a Google model id or `azure/<deployment>`. */
    id: string;
    label: string;
    provider: ImageProvider;
    /** The model behind an Azure deployment; absent for Google. */
    model?: string;
}

export interface ImageModelChoice {
    /** What the AI passes as `model` and what the admin page lists. */
    key: string;
    id: string;
    provider: ImageProvider;
    /** A plain name, without a deployment name. */
    label: string;
    /** One line the AI reads in the tool description. */
    hint: string;
}

const GOOGLE_KEYS: Readonly<Record<string, { key: string; label: string; hint: string }>> = {
    'gemini-3.1-flash-image-preview': { key: 'fast', label: 'Fast', hint: 'quick drafts and everyday pictures' },
    'gemini-3-pro-image-preview': { key: 'quality', label: 'Quality', hint: 'final visuals with fine detail or text in the image; slower and more expensive' },
};

/** Lower case letters, digits, dots and dashes; anything else becomes a dash. */
function slug(text: string): string {
    let out = '';
    for (const ch of text.toLowerCase()) {
        const ok = (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch === '.' || ch === '-';
        out += ok ? ch : '-';
    }
    while (out.includes('--')) out = out.replaceAll('--', '-');
    while (out.startsWith('-')) out = out.slice(1);
    while (out.endsWith('-')) out = out.slice(0, -1);
    return out.slice(0, 40) || 'image';
}

/** The model's own name of a configured entry, never the deployment name. */
function modelName(m: ConfiguredImageModel): string {
    if (m.provider !== 'azure') return m.label;
    if (m.model) return m.model;
    // listImageModels labels an Azure entry `model (deployment)` or just the deployment.
    const open = m.label.indexOf(' (');
    return open > 0 ? m.label.slice(0, open) : 'image model';
}

/** The configured models with their short keys, in the order given. */
export function imageModelChoices(models: readonly ConfiguredImageModel[]): ImageModelChoice[] {
    const used = new Set<string>();
    const out: ImageModelChoice[] = [];
    for (const m of models) {
        const google = m.provider === 'google' ? GOOGLE_KEYS[m.id] : undefined;
        const name = google ? google.label : modelName(m);
        const base = google ? google.key : slug(m.provider === 'openai' ? m.id : name);
        let key = base;
        for (let n = 2; used.has(key); n++) key = `${base}-${n}`;
        used.add(key);
        out.push({ key, id: m.id, provider: m.provider, label: name, hint: google ? google.hint : `${name} image model` });
    }
    return out;
}

/** The configured id behind a key (or an id given as such); null when it names none of `choices`. */
export function idForKey(choices: readonly ImageModelChoice[], keyOrId: string | null | undefined): string | null {
    const wanted = typeof keyOrId === 'string' ? keyOrId.trim() : '';
    if (!wanted) return null;
    const hit = choices.find((c) => c.key === wanted.toLowerCase()) || choices.find((c) => c.id === wanted);
    return hit ? hit.id : null;
}
