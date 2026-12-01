const EXTENSIONS: Readonly<Record<string, string>> = { 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/png': 'png' };

const NAME_SEPARATORS = new Set([' ', '-', '_']);

export const IMAGE_FILENAME_SCHEMA = {
    type: 'string',
    description: 'Short, descriptive file name based on the subject and intended use, such as cosmic-horse-blog-header. Do not include personal data. The file extension is added automatically.',
};

export function imageStem(name: unknown): string {
    if (typeof name !== 'string') return '';
    const leaf = name.slice(-160).split('/').pop()?.split('\\').pop() || '';
    const dot = leaf.lastIndexOf('.');
    const stem = dot > 0 ? leaf.slice(0, dot) : leaf;
    let out = '';
    for (const ch of stem.normalize('NFKD').toLowerCase()) {
        if ((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9')) out += ch;
        else if (NAME_SEPARATORS.has(ch) && out && !out.endsWith('-')) out += '-';
        if (out.length >= 70) break;
    }
    return out.endsWith('-') ? out.slice(0, -1) : out;
}

export function imageFilename(name: unknown, mime: string | null, fallback: string): string {
    const ext = mime && Object.hasOwn(EXTENSIONS, mime) ? EXTENSIONS[mime] : 'png';
    return `${imageStem(name) || fallback}.${ext}`;
}

export function imageFilenameFromKey(key: string, mime: string | null): string {
    const leaf = key.split('/').pop() || '';
    const separator = leaf.indexOf('--');
    const ext = leaf.split('.').pop();
    const knownMime = Object.keys(EXTENSIONS).find((type) => EXTENSIONS[type] === ext) || null;
    return imageFilename(separator > 0 ? leaf.slice(separator + 2) : null, mime || knownMime, 'generated-image');
}
