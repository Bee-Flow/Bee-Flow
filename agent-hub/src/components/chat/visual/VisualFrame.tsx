/**
 * The one frame element both visual renderers draw (./HtmlFrame.tsx, ./McpAppFrame.tsx).
 *
 *   sandbox="allow-scripts", nothing more: the frame gets an opaque origin, so it can reach no cookie, storage or DOM of
 *   the chat; it cannot open windows, navigate the chat, submit forms, download or ask for the camera.
 *   srcdoc (default)  the document as text, its Content-Security-Policy first (./frameDocument.ts)
 *   proxy             with SANDBOX_ORIGIN set, the sandbox proxy page on that host (server/routes/sandboxFrame.mts):
 *                     it says `ui/notifications/sandbox-proxy-ready`, the chat answers with the document in
 *                     `ui/notifications/sandbox-resource-ready`, and the proxy relays the rest
 *
 * Only messages whose source is this frame's own window reach `onMessage` (an opaque frame's origin is "null", so the
 * window is what identifies it). The height is set on the element, never by the frame itself.
 */
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { cx, TEXT_SM } from '@/ui/cx';
import type { DeclaredNetwork } from './frameDocument';
import { sandboxFrameUrl, sandboxOrigin } from './sandboxConfig';

const FRAME_SANDBOX = 'allow-scripts';
const NO_PERMISSIONS = "camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; payment 'none'; usb 'none'";
const PROXY_READY = 'ui/notifications/sandbox-proxy-ready';
const RESOURCE_READY = 'ui/notifications/sandbox-resource-ready';
const PROXY_READY_TIMEOUT_MS = 10_000;

/** How the chat posts to a frame: its window, any origin (an opaque frame has none to name). */
export type FramePost = (message: unknown) => void;

interface VisualFrameProps {
    title: string;
    /** The complete document the frame shows. */
    doc: string;
    height: number;
    /** The network an MCP App declared; only the sandbox proxy can grant it. */
    network?: DeclaredNetwork | null;
    onMessage: (data: unknown, post: FramePost) => void;
    className?: string;
}

function isProxyReady(data: unknown): boolean {
    return !!data && typeof data === 'object' && (data as { method?: unknown }).method === PROXY_READY;
}

export default function VisualFrame({ title, doc, height, network = null, onMessage, className }: VisualFrameProps) {
    const { t } = useTranslation();
    const ref = useRef<HTMLIFrameElement>(null);
    const proxy = sandboxOrigin();
    const proxyState = useRef<'waiting' | 'ready' | 'unavailable'>('waiting');
    const [proxyUnavailable, setProxyUnavailable] = useState(false);
    // nosemgrep: javascript.browser.security.wildcard-postmessage-configuration.wildcard-postmessage-configuration -- the frame is sandboxed without allow-same-origin, so its origin is opaque ("null") and no target origin can name it; the message goes to this frame's own contentWindow only and carries nothing the frame does not show anyway
    const post: FramePost = (message) => { ref.current?.contentWindow?.postMessage(message, '*'); };
    const handle = useEffectEvent((event: MessageEvent) => {
        const win = ref.current?.contentWindow;
        if (!win || event.source !== win) return;
        if (proxy && isProxyReady(event.data)) {
            if (proxyState.current !== 'waiting') return;
            proxyState.current = 'ready';
            // nosemgrep: javascript.browser.security.wildcard-postmessage-configuration.wildcard-postmessage-configuration -- the frame is sandboxed without allow-same-origin, so its origin is opaque ("null") and no target origin can name it; the message goes to this frame's own contentWindow only and carries nothing the frame does not show anyway
            win.postMessage({ jsonrpc: '2.0', method: RESOURCE_READY, params: { html: doc, title, sandbox: FRAME_SANDBOX } }, '*');
            return;
        }
        if (proxy && proxyState.current !== 'ready') return;
        onMessage(event.data, post);
    });
    useEffect(() => {
        const listener = (event: MessageEvent) => handle(event);
        window.addEventListener('message', listener);
        return () => window.removeEventListener('message', listener);
    }, []);
    useEffect(() => {
        if (ref.current) ref.current.style.height = `${height}px`;
    }, [height]);
    useEffect(() => {
        if (!proxy) return;
        const timer = window.setTimeout(() => {
            if (proxyState.current !== 'waiting') return;
            proxyState.current = 'unavailable';
            setProxyUnavailable(true);
        }, PROXY_READY_TIMEOUT_MS);
        return () => window.clearTimeout(timer);
    }, [proxy]);
    if (proxyUnavailable) {
        return <p role="status" className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>
            {t('rich_visuals.frame.sandbox_unavailable', 'The secure frame could not load. The chat answer is still available.')}
        </p>;
    }
    return (
        <iframe
            ref={ref}
            title={title}
            sandbox={FRAME_SANDBOX}
            allow={NO_PERMISSIONS}
            referrerPolicy="no-referrer"
            {...(proxy ? { src: sandboxFrameUrl(proxy, network) } : { srcDoc: doc })}
            data-testid="visual-frame"
            className={cx('block w-full min-w-0 border-0 bg-transparent', className)}
        />
    );
}
