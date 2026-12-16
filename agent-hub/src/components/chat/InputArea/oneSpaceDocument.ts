import { bindOffice } from '@/utils/oneSpaceOffice';
import { chatFileBytes } from '@/api/libraryFilesApi';
import { attachmentKey, cardVersion, fileVersionsOf, type FileVersion } from '../sideFile/fileVersions';
import { buildAttachments, type Attachment } from './attachmentFiles';
import type { ComposerAttachment } from './useFileIntake';

const LIMIT = 14 * 1024 * 1024;
const TOKEN = /^[a-f0-9]{32}$/;
const mimes: Record<string, string> = {
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
const protectedFiles = new WeakSet<object>();

export function hasOneSpaceFile(items: object) {
    return Array.isArray(items) && items.some(item => protectedFiles.has(item));
}
const results = new WeakMap<Element, Set<string>>();

export interface DocumentPanel {
    file: { name: string; local?: Blob } | null;
    selection?: unknown;
    open: (detail: { name: string; local: File }) => void;
    close: () => void;
    newChat: () => void;
}

type Row = { role?: string; attachments?: unknown[]; files?: unknown[] };
export interface DocumentComposer {
    panel: DocumentPanel;
    attachments: ComposerAttachment[];
    setAttachments: (change: (before: ComposerAttachment[]) => ComposerAttachment[]) => void;
    messages?: readonly Row[] | null;
}
export interface Copy {
    name: string;
    version: number;
    status: 'ready' | 'saving' | 'saved' | 'failed';
    save: (click: { isTrusted: boolean }) => void;
}
interface View extends DocumentComposer {
    busy: boolean;
    typed: boolean;
    showName: (name: string) => void;
    show: (copy: Copy | null) => void;
}
export type DocumentView = () => View | null;
interface Host {
    frame: Element;
    conversationId: string | null;
    trusted: () => boolean;
    publish: (message: Record<string, unknown>) => void;
    active: boolean;
    page: unknown;
    documentView?: DocumentView;
}

interface Link {
    id: string;
    name: string;
    attachment?: Attachment;
    waiting?: File;
    release?: () => void;
    clearAttachment?: () => void;
    sent?: boolean;
    key?: string;
    copy?: Copy & { fileKey: string };
    request?: string;
    timer?: ReturnType<typeof setTimeout>;
}

function format(name: string) {
    return name.slice(name.lastIndexOf('.') + 1).toLowerCase();
}

function zip(bytes: unknown): bytes is ArrayBuffer {
    if (!(bytes instanceof ArrayBuffer) || bytes.byteLength < 30 || bytes.byteLength > LIMIT) return false;
    return new DataView(bytes).getUint32(0) === 0x504b0304;
}

function readFile(data: Record<string, unknown>): File | null {
    if (Object.keys(data).some(key => !['type', 'version', 'id', 'name', 'bytes'].includes(key))) return null;
    const { name, bytes } = data;
    if (typeof name !== 'string' || name.trim() !== name || name.length > 255 || name.startsWith('.')
        || /[\\/:<>|"?*\p{C}]/u.test(name) || !/\.(?:pptx|docx|xlsx)$/i.test(name) || !zip(bytes)) return null;
    return new File([bytes], name, { type: mimes[format(name)] });
}

function uploads(rows: readonly Row[], name: string) {
    type Upload = { name?: unknown; content?: unknown; url?: unknown; storageKey?: unknown };
    return rows.flatMap(row => (row.attachments ?? []) as Upload[]).filter(file => (
        typeof file?.name === 'string' && file.name.toLowerCase() === name.toLowerCase()
    ));
}

function occupied(view: View, name: string): boolean {
    const rows = view.messages ?? [];
    return view.busy || !!view.attachments.length || !!view.panel.file || !!view.panel.selection
        || !!uploads(rows, name).length || !!fileVersionsOf(rows, name).length;
}

// Match a single upload from this hand-off, and only its own server version
// line. Never derive a download URL or a destination path from the model.
function latest(rows: readonly Row[], link: Link): FileVersion | undefined {
    const matching = uploads(rows, link.name);
    const original = matching[0];
    if (!original || matching.length !== 1) return;
    const source = attachmentKey(original);
    if (!source || (link.key ? source !== link.key : !link.attachment || original.content !== link.attachment.content)) return;
    link.key = source;
    link.attachment = undefined;
    return changedCopy(rows, link.name, source);
}

function changedCopy(rows: readonly Row[], name: string, source: string): FileVersion | undefined {
    const cards = rows.flatMap(row => row.role === 'assistant' ? row.files ?? [] : []);
    for (const raw of cards.reverse()) {
        const card = raw as { source?: string; officeOf?: { line?: unknown; library?: unknown } } | null;
        if (card?.source !== 'office_edit' || card.officeOf?.library) continue;
        const version = cardVersion(card);
        if (!version) continue;
        const line = card.officeOf?.line ?? version.name;
        if (typeof line !== 'string' || line.toLowerCase() !== name.toLowerCase()) continue;
        if (!sameLine(rows, version, name, source)) return;
        return version;
    }
}

function sameLine(rows: readonly Row[], version: FileVersion, name: string, source: string) {
    if (!Number.isSafeInteger(version.version) || version.version <= 1 || version.key === source ||
        format(version.name) !== format(name) || /[\\/:<>|"?*\p{C}]/u.test(version.name)) return false;
    const line = fileVersionsOf(rows, version.name);
    return line.some(v => v.origin === 'upload' && v.key === source) && line.at(-1)?.key === version.key;
}

function cannotOpen(view: View, name: string, move: boolean) {
    if (move) return view.typed || view.busy || !!view.panel.file || !!view.panel.selection;
    return occupied(view, name) || !!view.messages?.length;
}

/** Lives on one authenticated composer session, including its first chat remount. */
export class OneSpaceDocument {
    private link?: Link;
    private readonly host: Host;
    constructor(host: Host) { this.host = host; }

    get moving() { return !!this.link?.waiting; }
    get linked() { return !!this.link; }

    private view(): View | null {
        const h = this.host;
        return h.active && !h.page && h.trusted() ? h.documentView?.() ?? null : null;
    }

    receive(data: Record<string, unknown>) {
        const { id, type } = data;
        if (typeof id !== 'string' || !TOKEN.test(id)) return;
        if (type === 'onespace:document') return void this.offer(id, data);
        const link = this.link;
        if (!link || id !== link.id) return;
        if (type === 'onespace:document-close') return this.leave(false);
        if (type !== 'onespace:document-saved' || !link.request || link.request !== data.requestId || !this.view()) return;
        if (data.status === 'stale') this.close(false);
        else if (data.status === 'saved' || data.status === 'failed') this.finish(link, data.status);
    }

    private async offer(id: string, data: Record<string, unknown>) {
        const host = this.host;
        const answer = (status: 'busy' | 'accepted' | 'invalid') => host.publish({ type: 'bee-flow:document-result', version: 1, id, status });
        const seen = results.get(host.frame) ?? new Set<string>();
        if (seen.has(id)) return answer(this.link?.id === id && !!this.link.attachment ? 'accepted' : 'busy');
        const view = this.view();
        if (this.link || !view) return answer('busy');
        const file = readFile(data);
        if (!file) return answer('invalid');
        const move = !!host.conversationId;
        if (cannotOpen(view, file.name, move)) return answer('busy');
        if (seen.size >= 256) return answer('busy');
        seen.add(id);
        results.set(host.frame, seen);
        const link: Link = { id, name: file.name };
        this.link = link;
        if (move) {
            link.waiting = file;
            link.timer = setTimeout(() => {
                if (this.link !== link) return;
                this.close(false);
                answer('busy');
            }, 5000);
            view.panel.newChat();
            return;
        }
        return this.prepare(link, file);
    }

    private async prepare(link: Link, file: File) {
        const answer = (status: 'busy' | 'accepted' | 'invalid') => this.host.publish({
            type: 'bee-flow:document-result', version: 1, id: link.id, status,
        });
        try {
            const [attachment] = await buildAttachments([file]);
            const now = this.view();
            if (this.link !== link) return;
            if (!now || this.host.conversationId || now.messages?.length || occupied(now, file.name) || !attachment) {
                this.link = undefined;
                return answer('busy');
            }
            const release = bindOffice({ permits: (id, items) => this.permits(link, id, items) });
            if (!release) {
                this.link = undefined;
                return answer('busy');
            }
            link.release = release;
            protectedFiles.add(attachment);
            link.attachment = attachment;
            now.showName(file.name);
            now.panel.open({ name: file.name, local: file });
            const set = now.setAttachments;
            link.clearAttachment = () => set(before => before.filter(a => a !== attachment));
            set(before => before.length ? before : [attachment]);
            answer('accepted');
        } catch {
            if (this.link !== link) return;
            this.close(false);
            answer('invalid');
        }
    }

    /** Called with the exact array handed to the chat engine, before the tray is cleared. */
    canSubmit(attachments: object, gesture?: { isTrusted: boolean }): boolean {
        const link = this.link;
        return !!link && !!gesture?.isTrusted && !document.hidden && Array.isArray(attachments)
            && this.permits(link, this.host.conversationId, attachments);
    }

    private permits(link: Link, id: string | null, items: readonly unknown[]) {
        if (link !== this.link || !this.view() || this.host.conversationId !== id) return false;
        if (id) return !!link.sent && !items.length;
        return !!link.attachment && items.length === 1 && items[0] === link.attachment;
    }

    submitted(attachments: object): boolean {
        const link = this.link;
        if (!link || !this.view()) return false;
        if (link.sent) return true;
        if (!link.attachment || !Array.isArray(attachments) || !attachments.includes(link.attachment)) {
            this.close();
            return false;
        }
        link.sent = true;
        link.clearAttachment = undefined;
        return true;
    }

    update() {
        const link = this.link;
        if (!link) return;
        const view = this.view();
        if (!view) return this.close();
        if (link.waiting && !this.host.conversationId) {
            clearTimeout(link.timer);
            const file = link.waiting;
            link.waiting = undefined;
            void this.prepare(link, file);
            return;
        }
        if (link.attachment || link.sent) view.showName(link.name);
        if (!link.sent) {
            if (link.attachment && !view.attachments.includes(link.attachment)) this.close();
            return;
        }
        this.refreshCopy(link, view);
    }

    private refreshCopy(link: Link, view: View) {
        const file = this.host.conversationId ? latest(view.messages ?? [], link) : undefined;
        if (file?.key === link.copy?.fileKey) return;
        clearTimeout(link.timer);
        link.request = undefined;
        link.copy = file && { name: file.name, fileKey: file.key, version: file.version, status: 'ready',
            save: click => { if (click.isTrusted) void this.save(link, file); } };
        view.show(link.copy ?? null);
    }

    private current(link: Link, file: FileVersion) {
        const view = this.view();
        return this.link === link && !!view && !!this.host.conversationId && latest(view.messages ?? [], link)?.key === file.key;
    }

    private finish(link: Link, status: Copy['status']) {
        clearTimeout(link.timer);
        link.request = undefined;
        if (!link.copy || this.link !== link) return;
        link.copy = { ...link.copy, status };
        this.view()?.show(link.copy);
    }

    private async save(link: Link, file: FileVersion) {
        if (!this.current(link, file) || !link.copy || !['ready', 'failed'].includes(link.copy.status)) return;
        this.finish(link, 'saving');
        const requestId = Array.from(crypto.getRandomValues(new Uint8Array(16)), x => x.toString(16).padStart(2, '0')).join('');
        link.request = requestId;
        link.timer = setTimeout(() => this.finish(link, 'failed'), 30000);
        try {
            const result = await chatFileBytes(file.key, file.name);
            if (result.size > LIMIT) throw new Error('size');
            const bytes = await result.arrayBuffer();
            if (link.request !== requestId || !this.current(link, file)) return;
            if (!zip(bytes)) throw new Error('format');
            this.host.publish({ type: 'bee-flow:document-save', version: 1, id: link.id, requestId, bytes });
        } catch {
            if (link.request === requestId) this.finish(link, 'failed');
        }
    }

    leave(notify: boolean) {
        const view = this.view();
        const fresh = this.link?.sent && this.host.conversationId && view && !view.busy && !view.typed;
        this.close(notify);
        if (fresh) view.panel.newChat();
    }

    close(notify = true) {
        const link = this.link;
        if (!link) return;
        clearTimeout(link.timer);
        this.link = undefined;
        link.release?.();
        link.request = undefined;
        const view = this.host.documentView?.();
        link.clearAttachment?.();
        if (!link.sent && view && link.attachment) {
            if (view.panel.file?.local && view.panel.file.name === link.name) view.panel.close();
        }
        view?.show(null);
        view?.showName('');
        if (notify) this.host.publish({ type: 'bee-flow:document-close', version: 1, id: link.id });
    }
}
