/**
 * Which images of an answer are material for a file the same answer built, and which are a result of their own
 * (the web's imagesUsedInFiles.ts, pinned by imagesUsed.lockstep.test.ts).
 *
 * An answer that made a presentation or a Word document AND images usually made the images for that file: the file
 * is the result, the images went into it. Those are shown after the file card, folded under "Images used".
 *
 * When the call that built the file is on the message (its arguments name the images it placed), the split is
 * exact: an image is used when the file's arguments name its address, reference or file name, and the image a
 * used crop was cut from is used as well. Without that call (an older message), every image of the turn counts
 * as used.
 */

import type { ChatImage, ChatMessage, ToolActivity } from './types';

interface ImageSplit {
    /** Images that are a result of their own, in answer order. */
    shown: ChatImage[];
    /** Images that went into a file the answer built, in answer order. */
    used: ChatImage[];
}

const FILE_BUILDERS = new Set(['create_presentation', 'create_word_document', 'create_document']);
const CROP = 'crop_image';

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** A card of a presentation or a Word document: the kinds of file an image is placed in. */
function holdsImages(file: { kind?: string; name?: string }): boolean {
    const name = typeof file.name === 'string' ? file.name.toLowerCase() : '';
    return file.kind === 'presentation' || file.kind === 'word' || name.endsWith('.pptx') || name.endsWith('.docx');
}

/** One way of writing an address or a name, so `https://host/api/x?a=1` and `/api/x` compare equal. */
function normalised(value: string): string {
    let text = value.trim().toLowerCase();
    if (text.startsWith('http://') || text.startsWith('https://')) {
        const path = text.indexOf('/', text.indexOf('//') + 2);
        text = path < 0 ? '/' : text.slice(path);
    }
    const query = text.indexOf('?');
    return query < 0 ? text : text.slice(0, query);
}

/** Every string inside a value (the arguments of a call), normalised. */
function stringsIn(value: unknown, into: Set<string>): Set<string> {
    if (typeof value === 'string') into.add(normalised(value));
    else if (Array.isArray(value)) value.forEach((v) => stringsIn(v, into));
    else if (isObject(value)) Object.values(value).forEach((v) => stringsIn(v, into));
    return into;
}

/** The names an image goes by: its address, its reference, its file name. */
function namesOf(img: ChatImage): string[] {
    return [img.url, img.ref, img.filename].filter((v): v is string => typeof v === 'string' && v.trim() !== '').map(normalised);
}

type Crop = [output: string, named: string | null, lastMade: string | null];

/**
 * The images a crop was cut from: [output file name, the source it named, the image made last before it] per
 * crop. A crop that names no source, or names it in a way no image of the answer goes by, was cut from the image
 * made last before it.
 */
function cropSources(history: readonly ToolActivity[]): Crop[] {
    const crops: Crop[] = [];
    let lastMade: string | null = null;
    for (const e of history) {
        const filename = typeof e.filename === 'string' ? normalised(e.filename) : null;
        if (e.name !== CROP) {
            if (e.name === 'generate_image' && filename) lastMade = filename;
            continue;
        }
        const named = isObject(e.args) && typeof e.args.image === 'string' ? normalised(e.args.image) : null;
        if (filename) crops.push([filename, named, lastMade]);
    }
    return crops;
}

/** Mark as used every image a used crop was cut from (a crop of a crop as well). */
function addCropSources(images: readonly ChatImage[], used: boolean[], crops: readonly Crop[]): void {
    const known = new Set(images.flatMap(namesOf));
    let changed = true;
    while (changed) {
        changed = false;
        const usedNames = new Set(images.flatMap((img, i) => (used[i] ? namesOf(img) : [])));
        for (const [output, named, lastMade] of crops) {
            if (!usedNames.has(output)) continue;
            const source = named && known.has(named) ? named : lastMade;
            if (!source) continue;
            images.forEach((img, i) => {
                if (!used[i] && namesOf(img).includes(source)) {
                    used[i] = true;
                    changed = true;
                }
            });
        }
    }
}

export function splitImagesUsedInFiles(msg: Pick<ChatMessage, 'images' | 'files' | 'tools'>): ImageSplit {
    const images = (msg.images ?? []).filter(isObject);
    if (images.length === 0 || !(msg.files ?? []).some(holdsImages)) return { shown: images, used: [] };
    const history = (msg.tools ?? []).filter(isObject);
    const builds = history.filter((e) => FILE_BUILDERS.has(e.name) && isObject(e.args));
    if (builds.length === 0) return { shown: [], used: images };
    const placed = new Set<string>();
    builds.forEach((e) => stringsIn(e.args, placed));
    const used = images.map((img) => namesOf(img).some((n) => placed.has(n)));
    addCropSources(images, used, cropSources(history));
    return { shown: images.filter((_, i) => !used[i]), used: images.filter((_, i) => used[i]) };
}
