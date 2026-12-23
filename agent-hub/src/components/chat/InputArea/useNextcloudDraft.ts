import { officeConversation } from '@/utils/oneSpaceOffice';
import { hasOneSpaceFile, type Copy, type DocumentComposer, type DocumentView } from './oneSpaceDocument';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { attachSession, clearSession, detachSession, replacePage, sendFromPage, suspendPage, type PageOwner, type Selection } from './oneSpaceSession';
import { API_BASE } from '@/utils/helpers';
import { ncDraftSurface, resolveNcDraftSurface, workspacePanel } from '@/utils/ncDraft';

type Result = 'accepted' | 'busy' | 'invalid';
type Offer = (text: string) => boolean;

// Keep acknowledgements across composer remounts, never the draft text.
const handled = new WeakMap<Element, Map<string, Result>>();
const filesOffered = new WeakSet<Element>();

function offerOnce(results: Map<string, Result>, id: string, value: unknown, offer: Offer): Result {
    const previous = results.get(id);
    if (previous) return previous;
    let status: Result = 'invalid';
    if (typeof value === 'string' && value.length <= 8000 && value.trim() && !value.includes('\0')) {
        status = offer(value) ? 'accepted' : 'busy';
    }
    if (results.size >= 128) results.delete(results.keys().next().value as string);
    results.set(id, status);
    return status;
}

/** No wildcard origins, message text in acknowledgements or access to send. */
const documentMessages = new Set(['onespace:document', 'onespace:document-saved', 'onespace:document-close']);
type Session = ReturnType<typeof attachSession>;
function receiveDocument(session: Session, type: string, data: Record<string, unknown>) {
    if (!documentMessages.has(type)) return false;
    session?.document?.receive(data);
    return true;
}

interface Panel {
    issuer?: string;
    compact?: boolean;
    documentView?: DocumentView;
    owner: PageOwner | null;
    show: (selection: Selection | null) => void;
    active: { current: Session };
}
function listenForDraft(client: Window, top: Window, frame: Element, offer: Offer, panel: Panel): () => void {
    const origin = panel.issuer ?? client.location.origin;
    const results = handled.get(frame) ?? new Map<string, Result>();
    handled.set(frame, results);
    // Keep the sender's Window method. In ES modules WebKit can otherwise
    // attribute a reply to the recipient, breaking the source check in OneSpace.
    const publish = client.postMessage.bind(top);
    const trusted = () => {
        const current = resolveNcDraftSurface(client);
        return current?.kind === 'onespace' && current.top === top && current.frame === frame && (current.issuer ?? client.location.origin) === origin;
    };
    const session = attachSession(frame, panel.owner, {
        documentView: panel.documentView,
        publish: message => { if (trusted()) publish(message, origin); }, trusted, show: panel.show,
    });
    panel.active.current = session;
    const capabilities = session ? ['page-context-v1', 'draft-v1'] : ['draft-v1'];
    if (session?.tools) {
        capabilities.unshift('page-tools-v1');
        if (session.screenSupport === true) capabilities.unshift('page-screen-v1');
        if (session.flowSupport === true) capabilities.unshift('page-flow-v1');
    }
    if (session?.document) capabilities.push('document-v1');
    if (session && panel.compact) capabilities.push('compact-ui-v1');
    const ready = () => publish({ type: 'bee-flow:ready', version: 1, capabilities }, origin);
    const handleTrusted = (data: MessageEvent['data']) => {
        const { type, id, text } = data;
        if (type === 'onespace:hello') return ready();
        if (receiveDocument(session, type, data)) return;
        if (type === 'onespace:context') return replacePage(frame, session, data);
        if (type === 'onespace:page-action-result') return session?.action?.result(data);
        if (type !== 'onespace:draft' || typeof id !== 'string' || !/^[a-zA-Z0-9-]{1,64}$/.test(id)) return;
        const status = offerOnce(results, id, text, offer);
        publish({ type: 'bee-flow:draft-result', version: 1, id, status }, origin);
    };
    const receive = (event: MessageEvent) => {
        if (event.origin !== origin || event.source !== top || event.data?.version !== 1) return;
        if (trusted()) return handleTrusted(event.data);
        // A close can already be in transit when pagehide pauses the
        // bridge. Only the bound issuer can revoke the matching link.
        if (event.data.type !== 'onespace:document-close') return;
        const workspace = workspacePanel();
        if (workspace?.issuer === origin && workspace.paused?.()) session?.document?.receive(event.data);
    };
    // A native revalidation can outlive a Stop sharing message. Drop the
    // old page and grants synchronously, before asking Nextcloud for proof.
    const pause = () => { if (session) suspendPage(session); };
    if (origin !== client.location.origin) client.addEventListener('beeflow:workspace-pause', pause);
    client.addEventListener('message', receive);
    ready();
    const leave = (event: PageTransitionEvent) => {
        if (session && (!event.persisted || origin === client.location.origin)) clearSession(session);
    };
    client.addEventListener('pagehide', leave);
    return () => {
        client.removeEventListener('beeflow:workspace-pause', pause);
        client.removeEventListener('message', receive);
        client.removeEventListener('pagehide', leave);
        panel.active.current = null;
        if (session) detachSession(frame, session);
    };
}

interface Composer {
    enabled: boolean;
    input: string;
    busy: boolean;
    put: (text: string) => void;
    owner?: PageOwner | null;
    documents?: DocumentComposer | null;
}

function capabilities(owner?: PageOwner | null) {
    const screenSupport = owner?.tools === true && owner.screenSupport === true;
    // AppAPI's PHP proxy can buffer a whole SSE response. A tool waiting for
    // this frame's receipt must run over the direct HaRP stream.
    const direct = !!workspacePanel();
    const flowSupport = screenSupport && owner?.flowSupport === true && (direct || /\/exapps\/bee_flow\/?$/.test(API_BASE));
    return { screenSupport, flowSupport };
}

function matchesOwner(a: PageOwner | null, b: PageOwner) {
    return a && a.userId === b.userId && a.conversationId === b.conversationId && a.tools === b.tools
        && a.screenSupport === b.screenSupport && a.flowSupport === b.flowSupport;
}

/** Before the first question the attachment identifies the mode. Later the stored message does. */
export function useOfficeMode(attachments: object, messages?: readonly unknown[] | null, change?: (active: boolean) => void) {
    const active = hasOneSpaceFile(attachments) || officeConversation(messages);
    useEffect(() => { change?.(active); }, [change, active]);
    return active;
}

/** Only a logged-in regular composer can accept a draft, and only while empty. */
export default function useNextcloudDraft({ enabled, input, busy, put, owner, documents }: Composer) {
    // A new composer may have mounted while the paired surface was inactive.
    const [generation, reconnect] = useState(0);
    useEffect(() => {
        const resume = () => reconnect(value => value + 1);
        window.addEventListener('beeflow:workspace-resume', resume);
        return () => window.removeEventListener('beeflow:workspace-resume', resume);
    }, []);
    const [selection, show] = useState<Selection | null>(null);
    const active = useRef<Session>(null);
    const userId = owner?.userId;
    const tools = owner?.tools;
    const { screenSupport, flowSupport } = capabilities(owner);
    const conversationId = owner?.conversationId ?? null;
    const pending = useRef(false);
    const [copy, showCopy] = useState<Copy | null>(null);
    const [linked, showName] = useState('');
    const canOpen = !!documents && !!tools;
    const documentView = useEffectEvent(() => documents && canOpen
        ? { ...documents, typed: !!input, busy: busy || pending.current, show: showCopy, showName } : null);
    useEffect(() => { pending.current = false; }, [input]);
    const accept = useEffectEvent((text: string) => {
        if (!enabled || input || busy || pending.current) return false;
        pending.current = true;
        put(text);
        return true;
    });
    useEffect(() => {
        if (!enabled) return;
        const surface = ncDraftSurface();
        if (!surface) return;
        if (surface.kind === 'files') {
            if (filesOffered.has(surface.frame)) return;
            filesOffered.add(surface.frame);
            accept(surface.links);
            return;
        }
        return listenForDraft(window, surface.top, surface.frame, text => accept(text), {
            issuer: surface.issuer, compact: surface.compact,
            documentView: canOpen ? documentView : undefined,
            owner: userId ? { userId, conversationId, tools, screenSupport, flowSupport } : null, active, show,
        });
    }, [enabled, userId, conversationId, tools, screenSupport, flowSupport, canOpen, generation]);

    useEffect(() => {
        if (!workspacePanel()?.paused?.()) active.current?.document?.update();
    }, [documents, conversationId, busy, generation]);
    const canSend = (attachments: object, event?: { isTrusted: boolean }) => {
        const doc = active.current?.document;
        if (!hasOneSpaceFile(attachments) && !doc?.linked) return true;
        return !!(canOpen && input.trim() && doc?.canSubmit(attachments, event));
    };
    const closeDocument = () => active.current?.document?.leave(true);

    const remove = () => { if (active.current) clearSession(active.current); };
    const identity = { userId: userId ?? '', conversationId, tools, screenSupport, flowSupport };
    const send = (attachments: object, submit: () => void) => {
        const session = active.current;
        if (!enabled || !session || !matchesOwner(session, identity) || ncDraftSurface()?.kind !== 'onespace') return submit();
        sendFromPage(session, attachments, submit);
    };
    const view = enabled && matchesOwner(selection, identity) ? selection : null;
    return { page: view?.page ?? null, approval: view?.approval ?? null, remove, send, canSend,
        copy: canOpen ? copy : null, document: canOpen ? linked : '', closeDocument };
}
