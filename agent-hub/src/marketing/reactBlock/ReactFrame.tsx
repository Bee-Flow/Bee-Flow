import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { usePortalRoot } from '@/components/shared/portalRoot';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';
import { buildReactFrameDoc, buildSealedOuterDoc, SEALED_FRAME_SANDBOX, type FrameMode, type FramePolicy } from './frameDoc';
import type { BlockProps } from './blockProps';

/**
 * The sandboxed frame of one `react-component` block.
 *
 * No allow-same-origin: the frame is an opaque origin, cannot read this page,
 * its cookies or storage, and can only talk through postMessage. The parent
 * listens to its own frame only (`e.source === frame.contentWindow`, the check
 * that keeps two blocks on one page apart and ignores every other window).
 *
 * The srcdoc is rebuilt only when the code, the stylesheet, the theme or the
 * mode change (that reloads the frame, a sealed one in a fresh element, and resets the component's state). New
 * props are posted into the running frame instead (`bf-react-props`), so live
 * editing a prop keeps the component's state.
 *
 * policy 'sealed' (App Studio's react_block, frameDoc.ts SEALED_FRAME_CSP): the
 * sandbox is scripts only, the document carries a policy that loads and connects
 * nothing, the props (the app's data) go in by postMessage only, once the frame
 * has loaded and on every change, and a `bf-react-event` from this frame is
 * handed to onFrameEvent, which decides whether it does anything. When the event
 * carries an id (the frame's emit() waits for it), what onFrameEvent resolves to
 * goes back as `{ type: 'bf-react-result', id, ok }`: one boolean, true only for
 * a literal true, and only to the document that asked (a rebuilt frame starts its
 * ids again, so an answer meant for the old one is dropped). The element
 * here is the OUTER frame (frameDoc.ts buildSealedOuterDoc, ./sealedRelay.ts):
 * the component runs in a frame inside it and talks through its relay.
 */
export const FRAME_SANDBOX = 'allow-scripts allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation';

/** A frame may not report itself taller than this (px); a runaway layout loop stays on screen. */
export const MAX_FRAME_HEIGHT = 20000;

export interface ReactFrameProps {
    /** The runtime text; null while it loads (the frame then holds its space, empty). */
    runtime: string | null;
    compiled: string;
    css: string;
    /** The `:root{…}` rule of themeCss. */
    theme: string;
    /** Sealed only. The app host resolves its data-only font faces after the first paint. */
    fontCss?: string;
    props: BlockProps;
    mode: FrameMode;
    minHeight: number;
    title: string;
    /** The page's language, for the frame's `<html lang>`. */
    lang?: string;
    /** 'site' (default) or 'sealed'; see above. */
    policy?: FramePolicy;
    /**
     * Sealed only: the data of a `bf-react-event` message from this frame (untrusted). What it
     * returns (or resolves to) is the event's answer: true when the wired action ran to the end.
     */
    onFrameEvent?: (data: Record<string, unknown>) => boolean | void | Promise<boolean | void>;
    /** Fill the parent's height instead of following the content (a fixed box). */
    fill?: boolean;
    /** An auto-height app can style its contents in vh. Bound the feedback to one viewport. */
    limitToViewport?: boolean;
    /** Editor projects keep the sealed document across compatible changes. */
    refresh?: { retry: number; loading?: boolean };
    /** Switching a project route invalidates replies to the previous placement. */
    placement?: string;
    /**
     * Sealed only: the frame's console.error / console.warn lines (`bf-react-log`, untrusted
     * text). Given, the frame forwards them; left out (every browser), it keeps them.
     */
    onFrameLog?: (line: { level: 'error' | 'warn'; text: string }) => void;
    /**
     * Sealed only: whether the component drew (`bf-react-drawn`) or failed to (`bf-react-render-failed`,
     * its message: untrusted text). Any other error of the frame is not a failed draw.
     */
    onFrameDraw?: (outcome: { ok: true } | { ok: false; message: string }) => void;
    /**
     * Sealed only: a `bf-call` of a code component (untrusted; runtime/code/capabilityBroker.ts
     * answers it). Its reply goes back as `bf-reply` to the document that asked. Left out, a call
     * is dropped and the frame's own timeout answers it.
     */
    onFrameCall?: (data: Record<string, unknown>) => Promise<{ id: number; reply: { ok: true; value: unknown } | { ok: false; error: { code: string } } } | null>;
    /** Sealed only: what a code component reads of the app (`bf-state`), posted on load and on every change. */
    frameState?: { vars: Record<string, unknown>; strings: Record<string, string>; route?: Record<string, string | number> } | null;
}

type FrameMessage = { type?: unknown; height?: unknown } & Record<string, unknown>;

type DrawInput = { type: 'bf-project-update'; compiled: string; force: boolean; attempt: number } | { type: 'bf-react-props'; props: BlockProps } | { type: 'bf-react-fonts'; css: string };

function postInput(frame: HTMLIFrameElement | null, input: DrawInput): void {
    // nosemgrep: javascript.browser.security.wildcard-postmessage-configuration.wildcard-postmessage-configuration -- sandboxed srcDoc frame has an opaque origin, so '*' is the only target that reaches it; only public content or a sealed block's inputs and fonts available to the viewer go to this element's own frame
    frame?.contentWindow?.postMessage(input, '*');
}

/** The id an event asks its answer under: a safe non-negative integer, else null (nobody waits). */
function eventId(data: FrameMessage): number | null {
    const id = data.id;
    return typeof id === 'number' && Number.isSafeInteger(id) && id >= 0 ? id : null;
}

/** Hand the event to the host, and its answer, rebuilt, to the frame that asked while that document still stands. */
async function answerEvent(frame: HTMLIFrameElement, data: FrameMessage, handler: ReactFrameProps['onFrameEvent'], stillCurrent: () => boolean): Promise<void> {
    const id = eventId(data);
    let ok = false;
    try {
        ok = (await handler?.(data)) === true;
    } catch {
        ok = false;
    }
    if (id === null || !stillCurrent()) return;
    // nosemgrep: javascript.browser.security.wildcard-postmessage-configuration.wildcard-postmessage-configuration -- the sealed frame has an opaque origin; the answer is one boolean for an id the frame chose
    frame.contentWindow?.postMessage({ type: 'bf-react-result', id, ok }, '*');
}

/** Hand a code component's call to the broker, and its reply, rebuilt, to the document that asked. */
async function answerCall(frame: HTMLIFrameElement, data: FrameMessage, handler: ReactFrameProps['onFrameCall'], stillCurrent: () => boolean): Promise<void> {
    let out: Awaited<ReturnType<NonNullable<ReactFrameProps['onFrameCall']>>> = null;
    try {
        out = (await handler?.(data)) ?? null;
    } catch {
        out = eventId(data) === null ? null : { id: eventId(data) as number, reply: { ok: false, error: { code: 'failed' } } };
    }
    if (!out || !stillCurrent()) return;
    const message = out.reply.ok
        ? { type: 'bf-reply', id: out.id, ok: true, value: out.reply.value }
        : { type: 'bf-reply', id: out.id, ok: false, error: { code: out.reply.error.code } };
    // nosemgrep: javascript.browser.security.wildcard-postmessage-configuration.wildcard-postmessage-configuration -- the sealed frame has an opaque origin; the reply answers a call this instance's broker checked
    frame.contentWindow?.postMessage(message, '*');
}

function postState(frame: HTMLIFrameElement | null, state: ReactFrameProps['frameState']): void {
    if (!state) return;
    // nosemgrep: javascript.browser.security.wildcard-postmessage-configuration.wildcard-postmessage-configuration -- the sealed frame has an opaque origin; the state holds the variables and texts this instance declared
    frame?.contentWindow?.postMessage({ type: 'bf-state', vars: state.vars, strings: state.strings, ...(state.route ? { route: state.route } : {}) }, '*');
}

type Notices = Pick<ReactFrameProps, 'onFrameLog' | 'onFrameDraw'>;

const NOTICES = new Set(['bf-react-log', 'bf-react-render-failed', 'bf-react-drawn']);
/** A console line or the outcome of a draw: what the page hears of the frame, not what it does. */
const isNotice = (data: FrameMessage): boolean => NOTICES.has(String(data.type));

/** A console line handed to the log listener as text; a draw's outcome (a failure with its message) to the draw listener. */
function forwardNotice(data: FrameMessage, listeners: Notices): void {
    if (data.type === 'bf-react-drawn') { listeners.onFrameDraw?.({ ok: true }); return; }
    if (data.type === 'bf-react-render-failed') {
        if (typeof data.message === 'string') listeners.onFrameDraw?.({ ok: false, message: data.message });
        return;
    }
    if (typeof data.text === 'string') listeners.onFrameLog?.({ level: data.level === 'warn' ? 'warn' : 'error', text: data.text });
}

/**
 * The key of the frame element for a document. A sealed frame (an App Studio block) gets a new
 * element for every new document: a browser keeps the document an iframe was inserted with when its
 * srcdoc changes again before that first one loaded (a block drawn at once from a cached build:
 * first with the stand-in theme, the page's theme a moment later). The website's block keeps its
 * element, so a new theme or language never shows an empty frame while the new document loads.
 */
function useDocKey(srcDoc: string | undefined, sealed: boolean): number {
    const [docKey, setDocKey] = useState(0);
    useAdjustOnChange([srcDoc] as const, () => { if (sealed) setDocKey((k) => k + 1); });
    return docKey;
}

/** Read the latest committed value in load and message handlers without replacing listeners. */
function useLatest<T>(value: T) {
    const ref = useRef(value);
    useEffect(() => { ref.current = value; }, [value]);
    return ref;
}

/** The latest state for a code component's frame, posted whenever it changes; the ref for the load handler. */
function useFrameState(frameRef: RefObject<HTMLIFrameElement | null>, sealed: boolean, frameState: ReactFrameProps['frameState'], blocked: boolean) {
    const stateJson = frameState ? JSON.stringify(frameState) : '';
    const latest = useLatest(frameState);
    useEffect(() => { if (sealed && !blocked && stateJson) postState(frameRef.current, latest.current); }, [frameRef, sealed, stateJson, latest, blocked]);
    return latest;
}

/**
 * A late font must keep the document alive. Replacing it would discard a selection, pending
 * calls and typed input. Replay the latest rules on load if they arrived before the relay.
 */
function useFrameFonts(frameRef: RefObject<HTMLIFrameElement | null>, css: string | undefined) {
    useEffect(() => {
        if (css !== undefined) postInput(frameRef.current, { type: 'bf-react-fonts', css });
    }, [frameRef, css]);
    return () => {
        if (css) postInput(frameRef.current, { type: 'bf-react-fonts', css });
    };
}

/** The frame's height from a resize message, or null when the message carries none. */
function reportedHeight(data: FrameMessage): number | null {
    const h = Number(data.height);
    if (!Number.isFinite(h) || h < 0) return null;
    return Math.min(Math.ceil(h), MAX_FRAME_HEIGHT);
}

type BridgeProps = Pick<ReactFrameProps, 'onFrameEvent' | 'onFrameCall' | 'onFrameLog' | 'onFrameDraw' | 'minHeight' | 'compiled' | 'placement'>
    & { srcDoc?: string; sealed: boolean; blocked: boolean };

function useFrameBridge(frameRef: RefObject<HTMLIFrameElement | null>, params: BridgeProps) {
    const { onFrameEvent, onFrameCall, onFrameLog, onFrameDraw, minHeight, compiled, placement, srcDoc, sealed, blocked } = params;
    const notices = useRef<Notices>({ onFrameLog, onFrameDraw });
    useEffect(() => { notices.current = { onFrameLog, onFrameDraw }; }, [onFrameLog, onFrameDraw]);
    const [height, setHeight] = useState(minHeight);

    const onEvent = useLatest(onFrameEvent);
    const onCall = useLatest(blocked ? undefined : onFrameCall);
    // Which document the frame holds: an answer goes only to the document whose event it answers.
    const docGeneration = useRef(0);
    useEffect(() => { docGeneration.current += 1; }, [srcDoc, compiled, placement, blocked]);
    useEffect(() => {
        const onMessage = (e: MessageEvent) => {
            const frame = frameRef.current;
            if (!frame?.contentWindow || e.source !== frame.contentWindow) return;
            const data = (e.data && typeof e.data === 'object' ? e.data : {}) as FrameMessage;
            if (isNotice(data)) {
                if (sealed) forwardNotice(data, notices.current);
                return;
            }
            if (data.type === 'bf-call' || data.type === 'bf-react-event') {
                if (!sealed) return;
                const asked = docGeneration.current;
                const current = () => docGeneration.current === asked && frameRef.current === frame;
                void (data.type === 'bf-call' ? answerCall(frame, data, onCall.current, current) : answerEvent(frame, data, onEvent.current, current));
                return;
            }
            if (data.type !== 'bf-react-resize') return;
            const next = reportedHeight(data);
            if (next !== null) setHeight(next);
        };
        window.addEventListener('message', onMessage);
        return () => window.removeEventListener('message', onMessage);
    }, [sealed, onCall, onEvent, frameRef]);

    return height;
}

type Refresh = Pick<ReactFrameProps, 'compiled' | 'refresh' | 'onFrameEvent'> & { hot: boolean; docKey: number; moduleText: string };
type Attempt = { id: number; force: boolean; status: 'ready' | 'applying' | 'paused' };

function refreshResult(data: FrameMessage, attempt: Attempt): Attempt['status'] | null {
    if (attempt.status !== 'applying' || !data.value || typeof data.value !== 'object') return null;
    const value = data.value as Record<string, unknown>;
    if (value.attempt !== attempt.id) return null;
    if (value.state === 'applied') return 'ready';
    return value.state === 'pending' || value.state === 'failed' ? 'paused' : null;
}

/** Hold the next revision's inputs on the host until that update has been applied.
 * A deferred or failed attempt stays paused until another update or an explicit retry. */
function useEditorRefresh({ hot, docKey, moduleText, compiled, refresh, onFrameEvent }: Refresh) {
    const [attempt, setAttempt] = useState<Attempt>({ id: 0, force: false, status: 'ready' });
    const retry = refresh?.retry;
    useAdjustOnChange([compiled, docKey, retry] as const, ([, previousDoc, previousRetry]) => {
        if (!hot) return;
        const fresh = docKey !== previousDoc && compiled === moduleText;
        setAttempt(old => ({ id: old.id + 1, force: retry !== previousRetry, status: fresh ? 'ready' : 'applying' }));
    });
    const loading = refresh?.loading;
    const blocked = hot && (loading || attempt.status !== 'ready');
    const update = useMemo(() => hot && !loading && attempt.status === 'applying'
        ? { type: 'bf-project-update' as const, compiled, force: attempt.force, attempt: attempt.id }
        : null, [hot, loading, attempt, compiled]);
    const onEvent = (data: FrameMessage) => {
        if (hot && data.event === 'studio.refresh') {
            const status = refreshResult(data, attempt);
            if (!status) return;
            setAttempt(current => current === attempt ? { ...current, status } : current);
        } else if (blocked) return;
        return onFrameEvent?.(data);
    };
    return { blocked, update, onEvent };
}

function framePolicy(sealed: boolean) {
    return sealed
        ? { sandbox: SEALED_FRAME_SANDBOX, referrerPolicy: 'no-referrer' as const, allow: '' }
        : { sandbox: FRAME_SANDBOX, loading: 'lazy' as const };
}

function frameSizing(fill: boolean, limitToViewport: boolean) {
    return fill ? ' h-full' : limitToViewport ? ' max-h-dvh' : '';
}

function useDevicePortal() {
    const portal = usePortalRoot()?.ownerDocument;
    const container = portal && portal !== document ? portal.defaultView?.frameElement : null;
    return !!container && container.ownerDocument === document && container.hasAttribute('data-studio-device');
}

export default function ReactFrame({ runtime, compiled, css, theme, fontCss, props, mode, minHeight, title, lang = '', policy = 'site', onFrameEvent, fill = false, limitToViewport = false, onFrameLog, onFrameDraw, onFrameCall, frameState = null, refresh, placement }: ReactFrameProps) {
    const sealed = policy === 'sealed';
    const hot = sealed && refresh !== undefined;
    const log = sealed && (hot || Boolean(onFrameLog));
    const [initialModule] = useState(compiled);
    const moduleText = hot ? initialModule : compiled;
    const frameRef = useRef<HTMLIFrameElement>(null);
    const inDevice = useDevicePortal();

    // One JSON string per distinct set of props: a parent that hands a new
    // object with the same values posts nothing and rebuilds nothing.
    const propsJson = JSON.stringify(props ?? {});
    const currentProps = useMemo(() => JSON.parse(propsJson) as BlockProps, [propsJson]);
    const latestProps = useLatest(currentProps);

    // The props the document is built with: the ones current when the
    // document last had to be rebuilt, not every later edit.
    const [docProps, setDocProps] = useState(currentProps);
    useAdjustOnChange([runtime, moduleText, css, theme, mode, lang, policy, log], () => setDocProps(currentProps));
    const srcDoc = useMemo(
        () => {
            if (runtime === null) return undefined;
            const doc = buildReactFrameDoc({ runtime, compiled: moduleText, css, theme, props: docProps, mode, lang, policy, log });
            // Sealed: the component's frame sits inside an outer frame whose policy it cannot navigate past (frameDoc.ts).
            return policy === 'sealed' ? buildSealedOuterDoc(doc, title, inDevice) : doc;
        },
        [runtime, moduleText, css, theme, docProps, mode, lang, policy, title, log, inDevice],
    );
    const docKey = useDocKey(srcDoc, sealed);
    const { blocked, update, onEvent } = useEditorRefresh({ hot, docKey, moduleText, compiled, refresh, onFrameEvent });
    const height = useFrameBridge(frameRef, { onFrameEvent: onEvent, onFrameCall, onFrameLog, onFrameDraw, minHeight, compiled, placement, srcDoc, sealed, blocked });
    useEffect(() => { if (update && srcDoc) postInput(frameRef.current, update); }, [update, srcDoc]);
    const latestState = useFrameState(frameRef, sealed, frameState, blocked);
    const replayFonts = useFrameFonts(frameRef, sealed ? fontCss : undefined);
    useEffect(() => {
        // A paused hot update holds incoming settings until the maker accepts the change.
        if (blocked || srcDoc === undefined || (!hot && currentProps === docProps)) return;
        postInput(frameRef.current, { type: 'bf-react-props', props: currentProps });
    }, [blocked, currentProps, docProps, srcDoc, hot, refresh?.retry]);

    // Props edited while the new document was loading were posted to the old
    // one; send the latest once the frame is up. A sealed document holds no
    // props at all: it always gets them here.
    const onLoad = () => {
        replayFonts();
        if (update) postInput(frameRef.current, update);
        if (blocked) return;
        if (sealed) postState(frameRef.current, latestState.current);
        if (sealed || latestProps.current !== docProps) postInput(frameRef.current, { type: 'bf-react-props', props: latestProps.current });
    };

    const sizing = frameSizing(fill, limitToViewport);
    return (
        <iframe
            key={docKey}
            ref={frameRef}
            srcDoc={srcDoc}
            title={title}
            {...framePolicy(sealed)}
            data-cms-frame="react"
            height={fill ? undefined : height}
            onLoad={onLoad}
            className={`w-[100%] [border:none] [display:block] [overflow:hidden] [background:transparent]${sizing}`}
        />
    );
}
