import { OneSpaceDocument, type DocumentView } from './oneSpaceDocument';
import { withOneSpaceDocument } from '@/utils/oneSpaceOffice';
import { oneSpacePage, withOneSpacePage, type OneSpacePage, type PageOpening } from '@/utils/oneSpacePage';
import { createPageTurn, type Approval } from './oneSpaceActions';

export type PageOwner = { userId: string; conversationId: string | null; tools?: boolean; screenSupport?: boolean; flowSupport?: boolean };
export interface Selection extends PageOwner {
    page: OneSpacePage | null;
    approval: Approval | null;
}
interface Panel {
    documentView?: DocumentView;
    publish: (message: Record<string, unknown>) => void;
    trusted: () => boolean;
    show: (selection: Selection | null) => void;
}
interface Session extends Selection, Panel {
    frame: Element;
    document?: OneSpaceDocument;
    opening?: PageOpening;
    active: boolean;
    sharing: boolean;
    token?: string;
    scope?: string;
    grants: Set<string>;
    action?: ReturnType<typeof createPageTurn>;
}

// A fresh conversation replaces the home composer with its chat composer.
// Transfer the choice only across that remount, within the same frame and user.
const sessions = new WeakMap<Element, Session>();
const awaitingClear = new WeakSet<Element>();

function update(session: Session) {
    if (!session.active) return;
    const { userId, conversationId, page, approval, tools, screenSupport, flowSupport } = session;
    session.show({ userId, conversationId, page, approval, tools, screenSupport, flowSupport });
}

function retire(session: Session, refuse = true) {
    session.action?.close(refuse);
    session.action = undefined;
    session.approval = null;
}

function withdraw(session: Session, refuse = true) {
    retire(session, refuse);
    session.sharing = false;
    session.page = null;
    session.token = undefined;
    session.grants.clear();
    session.scope = undefined;
    session.opening = undefined;
}

// Revalidating the same workspace retires page grants independently of
// an open document. A changed identity destroys the entire workspace.
export function suspendPage(session: Session): void {
    if (!session.sharing) return;
    withdraw(session, false);
    update(session);
}

export function clearSession(session: Session, refuse = true): void {
    session.document?.close();
    // Includes a temporary gap while the host is opening another app.
    if (!session.sharing) return;
    withdraw(session, refuse);
    awaitingClear.add(session.frame);
    update(session);
    session.publish({ type: 'bee-flow:context-remove', version: 1 });
}

function sameOwner(session: Session, owner: PageOwner | null) {
    if (!owner || session.userId !== owner.userId || session.tools !== owner.tools || session.screenSupport !== owner.screenSupport || session.flowSupport !== owner.flowSupport) return false;
    return session.conversationId === owner.conversationId
        || (!owner.conversationId && !!session.document?.moving)
        || (!session.conversationId && !!owner.conversationId && session.opening?.id === owner.conversationId);
}

export function attachSession(frame: Element, owner: PageOwner | null, panel: Panel): Session | null {
    const last = sessions.get(frame);
    if (last && !sameOwner(last, owner)) {
        // Never submit an old account's opaque decision handle under a new account.
        clearSession(last, !!owner && owner.userId === last.userId);
        sessions.delete(frame);
    }
    if (!owner) {
        panel.show(null);
        return null;
    }
    if (!owner.conversationId && last?.document?.moving) withdraw(last);
    const session: Session = Object.assign(sessions.get(frame) ?? {
        frame, sharing: false, page: null, approval: null, grants: new Set<string>(),
    }, owner, panel, { active: true });
    if (owner.tools && panel.documentView) session.document ??= new OneSpaceDocument(session);
    else if (session.document) {
        session.document.close();
        session.document = undefined;
    }
    sessions.set(frame, session);
    update(session);
    return session;
}

export function detachSession(frame: Element, session: Session): void {
    session.active = false;
    queueMicrotask(() => {
        if (sessions.get(frame) !== session || session.active) return;
        sessions.delete(frame);
        clearSession(session);
    });
}

function acknowledgeRemoval(frame: Element, message: Record<string, unknown>, validId: boolean) {
    if (message.context === null && message.suspended === undefined && (message.id === undefined || validId)) {
        awaitingClear.delete(frame);
    }
}

/** An invalid replacement also withdraws the previous page. Never echo the outline. */
export function replacePage(frame: Element, session: Session | null, message: Record<string, unknown>): void {
    const { id, context } = message;
    const validId = typeof id === 'string' && /^[a-zA-Z0-9-]{1,64}$/.test(id);
    const paused = message.suspended === true && !!session?.tools && context === null && validId;
    // A queued refresh (including a temporary app transition) is not
    // acknowledgement of withdrawing consent on chip removal or chat change.
    acknowledgeRemoval(frame, message, validId);
    if (!session?.active || awaitingClear.has(frame)) return;
    const page = id === undefined || validId ? oneSpacePage(context, session.tools, session.screenSupport, session.flowSupport) : null;
    select(session, page, paused);
    if (!validId) return;
    const status = page ? 'accepted' : context === null ? 'cleared' : 'invalid';
    session.publish({ type: 'bee-flow:context-result', version: 1, id, status });
}

function refreshScope(session: Session, page: OneSpacePage | null) {
    if (page) {
        const scope = page.pageId ? [page.approval, page.screenOnly, page.flow].join(':') : 'view';
        if (session.scope !== scope) session.grants.clear();
        session.scope = scope;
    }
}

function select(session: Session, page: OneSpacePage | null, paused: boolean) {
    if (!paused) session.document?.close();
    if (!page && !paused) withdraw(session);
    else {
        const previous = session.page;
        refreshScope(session, page);
        // Only a pending host action may accept a successor snapshot. Other
        // navigation invalidates the turn even when sharing stays on.
        if (previous?.pageId && previous.flow) {
            if (!page?.pageId || !session.action?.rescan(page)) retire(session);
        } else if (replaced(previous, page)) retire(session);
        session.page = page;
        session.sharing = true;
    }
    update(session);
}

function replaced(previous: OneSpacePage | null, page: OneSpacePage | null) {
    return !page || page.pageId !== previous?.pageId || page.app !== previous?.app
        || page.screenOnly !== previous?.screenOnly || (page.pageId && page.flow);
}

function bindTools(session: Session) {
    const snapshot = session.page;
    if (!session.tools || !snapshot?.pageId) return;
    session.token ??= Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
    session.action = createPageTurn(snapshot, {
        conversationId: session.conversationId,
        sessionId: session.token,
        grants: session.grants,
        current: () => {
            const conversationId = session.conversationId || session.opening?.id;
            if (!conversationId || !/^[a-zA-Z0-9_-]{1,128}$/.test(conversationId)) return null;
            if (!session.active || !session.trusted() || sessions.get(session.frame) !== session) return null;
            const page = session.page;
            if (!page?.pageId || page.screenOnly !== snapshot.screenOnly) return null;
            // A live flow verifies the current app against its own snapshot
            // and the sole pending launcher. Legacy turns stay on one page.
            if (snapshot.flow ? !page.flow || page.approval !== snapshot.approval
                : page.app !== snapshot.app || page.pageId !== snapshot.pageId) return null;
            return { page, conversationId };
        },
        publish: message => session.publish(message),
        show(approval) {
            session.approval = approval;
            update(session);
        },
    });
    return session.action.turn;
}

export function sendFromPage(session: Session, attachments: object, submit: () => void) {
    if (!session.active || !session.trusted() || sessions.get(session.frame) !== session) return submit();
    if (!session.page && session.document?.submitted(attachments)) {
        // The direct chat gets a normal attachment and its own file tools.
        // Track the returned id on the first turn only, without sending a page.
        if (session.conversationId) return submit();
        session.opening = { id: null };
        return withOneSpaceDocument(attachments, submit, session.opening);
    }
    if (!session.page) return submit();
    if (session.action) {
        retire(session);
        update(session);
    }
    session.opening = session.conversationId ? undefined : { id: null };
    withOneSpacePage(session.page, attachments, submit, session.opening, bindTools(session));
}
