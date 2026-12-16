/** A short, visible page outline. No URLs, markup, credentials, DOM objects or opaque metadata. */
interface Outline {
    app: string;
    label: string;
    title?: string;
    sections: { label: string; items: string[] }[];
}

interface PageControl { id: string; label: string; kind: 'focus' | 'fill' | 'activate' }
export interface InteractivePage extends Outline {
    pageId: string;
    controls: PageControl[];
    approval: 'always' | 'safe' | 'remember' | 'all';
    /** A live tool stream waits for each receipt before requesting another step. */
    flow?: true;
    /** The user permits only visible page controls, never connector-side operations. */
    screenOnly?: true;
}
export type OneSpacePage = InteractivePage | (Outline & { pageId?: never; screenOnly?: never });

export const oneSpaceId = (v: unknown): v is string => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(v);

const linkPrefixes = ['www.', 'mailto:', 'data:', 'javascript:', 'blob:', 'file:', 'tel:'];
const letter = (c: string) => c >= 'a' && c <= 'z';
const digit = (c: string) => c >= '0' && c <= '9';

// Unicode case-insensitive ASCII letters also match long s and the Kelvin sign.
function foldLetter(c: string): string {
    if (c === '\u017f') return 's';
    if (c === '\u212a') return 'k';
    return c >= 'A' && c <= 'Z' ? c.toLowerCase() : c;
}

function forbiddenCode(code: number): boolean {
    return code <= 0x1f || (code >= 0x7f && code <= 0x9f)
        || code === 0x200b || (code >= 0x2028 && code <= 0x202e)
        || (code >= 0x2066 && code <= 0x2069) || code === 0xfeff;
}

function linkAt(text: string, index: number, scheme: boolean): boolean {
    if (scheme && text.startsWith('://', index)) return true;
    const previous = text[index - 1];
    if (text.startsWith('//', index) && (!previous || !previous.trim())) return true;
    if (previous && (letter(previous) || digit(previous) || previous === '_')) return false;
    return linkPrefixes.some(prefix => text.startsWith(prefix, index));
}

function unsafeText(value: string): boolean {
    const text = Array.from(value, foldLetter).join('');
    const lastClose = text.lastIndexOf('>');
    let scheme = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (forbiddenCode(text.charCodeAt(i)) || linkAt(text, i, scheme)) return true;
        if (c === '<' && i < lastClose) {
            const start = text[i + 1] === '/' ? text[i + 2] : text[i + 1];
            if (start === '!' || letter(start)) return true;
        }
        // A scheme starts with a letter and may continue with digits, +, - or dot.
        scheme = letter(c) || (scheme && (digit(c) || '+.-'.includes(c)));
    }
    return false;
}

export const plainOneSpaceText = (value: unknown, limit: number): value is string =>
    typeof value === 'string' && value.length <= limit && !!value.trim() && !unsafeText(value);

export function oneSpaceRecord(value: unknown, names: string[]): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(key => names.includes(key));
}

function section(value: unknown): OneSpacePage['sections'][number] | null {
    if (!oneSpaceRecord(value, ['label', 'items']) || !plainOneSpaceText(value.label, 100)) return null;
    const items = value.items;
    if (!Array.isArray(items) || items.length > 25) return null;
    const lines: string[] = [];
    for (const item of items) {
        if (!plainOneSpaceText(item, 400)) return null;
        lines.push(item);
    }
    return { label: value.label, items: lines };
}

function isTitle(title: unknown): title is string | undefined {
    return title === undefined || title === '' || plainOneSpaceText(title, 200);
}

function validMode(mode: unknown, flow: boolean): mode is InteractivePage['approval'] {
    return mode === 'always' || mode === 'safe' || (flow && (mode === 'remember' || mode === 'all'));
}

function interactivePage(page: Outline, value: Record<string, unknown>, screenSupport: boolean, flowSupport: boolean): InteractivePage | null {
    const { pageId, controls, approval = 'always' } = value;
    const flow = value.flow === true && screenSupport && flowSupport;
    if ('flow' in value && !flow) return null;
    if (!oneSpaceId(pageId) || !validMode(approval, flow)) return null;
    const parsed = readControls(controls);
    if (!parsed) return null;
    const result: InteractivePage = { ...page, pageId, controls: parsed, approval };
    if (flow) result.flow = true;
    // This restriction must never be stripped or interpreted as native access.
    if ('screenOnly' in value) {
        if (!screenSupport || value.screenOnly !== true) return null;
        result.screenOnly = true;
    }
    return result;
}

function readControls(controls: unknown): PageControl[] | null {
    if (!Array.isArray(controls) || controls.length > 50) return null;
    const result: PageControl[] = [];
    const seen = new Set<string>();
    for (const item of controls) {
        if (!oneSpaceRecord(item, ['kind', 'id', 'label'])) return null;
        const { id, kind, label } = item;
        if (!oneSpaceId(id) || seen.has(id) || !plainOneSpaceText(label, 100)) return null;
        if (kind !== 'focus' && kind !== 'fill' && kind !== 'activate') return null;
        seen.add(id);
        result.push({ id, label, kind });
    }
    return result;
}

const outlineKeys = ['app', 'label', 'title', 'sections'];
const toolKeys = [...outlineKeys, 'pageId', 'controls', 'approval', 'screenOnly', 'flow'];

function hasControls(value: Record<string, unknown>) {
    return 'pageId' in value || 'controls' in value || 'approval' in value || 'screenOnly' in value || 'flow' in value;
}

/** Construct a fresh allow-listed object, bounded even when the sender is outdated. */
export function oneSpacePage(value: unknown, tools = false, screenSupport = false, flowSupport = false): OneSpacePage | null {
    if (!oneSpaceRecord(value, tools ? toolKeys : outlineKeys)) return null;
    const { app, label, title, sections } = value;
    if (!oneSpaceId(app) || !plainOneSpaceText(label, 100)) return null;
    if (!isTitle(title)) return null;
    if (!Array.isArray(sections) || sections.length > 12) return null;
    const page: Outline = { app, label, ...(title ? { title } : {}), sections: [] };
    if (!addSections(page, sections)) return null;
    return tools && hasControls(value) ? interactivePage(page, value, screenSupport, flowSupport) : page;
}

function addSections(page: Outline, sections: unknown[]) {
    let length = page.app.length + page.label.length + (page.title?.length ?? 0);
    for (const value of sections) {
        const part = section(value);
        if (!part) return false;
        length += part.label.length + part.items.reduce((n, item) => n + item.length, 0);
        if (length > 12000) return false;
        page.sections.push(part);
    }
    return true;
}

// The existing composer hands its own attachment array to the engine, which
// builds the request synchronously. Keying by that array keeps other composers,
// retries and background actions out. Even a refused send leaves no next turn.
// Only the ID reported on this request may replace a fresh conversation.
// The binding is held outside the JSON request, history and attachment list.
export type PageOpening = { id: string | null };
export type PageEvent = 'onespace_action' | 'onespace_confirm';
export interface PageTurn {
    sessionId: string;
    conversationId: string | null;
    receive: (event: PageEvent, data: unknown) => void;
    end?: () => void;
}
interface Submission { page: OneSpacePage; opening?: PageOpening; tools?: PageTurn }
const sending = new WeakMap<object, Submission>();

export function withOneSpacePage(page: OneSpacePage | null, attachments: object, send: () => void, opening?: PageOpening, tools?: PageTurn): void {
    if (!page) return send();
    sending.set(attachments, { page, opening, tools });
    try { send(); } finally { sending.delete(attachments); }
}

export function takeOneSpacePage(attachments: object): Submission | undefined {
    const page = sending.get(attachments);
    if (page) sending.delete(attachments);
    return page;
}
