/**
 * The `McpApp` component of the Bee Flow catalogue: the View an MCP server ships with a tool (MCP Apps, SEP-1865,
 * spec 2026-01-26), read by the server after the call (server/core/conversation/mcpAppHost.mts) and shown in a
 * sandboxed frame (./VisualFrame.tsx) under a label that names the server.
 *
 * The host side of the MCP Apps bridge (JSON-RPC 2.0 over postMessage), the subset this round supports:
 *   ui/initialize                     answered with the host context (theme, style variables, locale, inline display)
 *   ui/notifications/initialized      then the tool's input and result go to the View (tool-input, tool-result)
 *   ui/notifications/size-changed     sizes the frame
 *   ui/open-link                      opened by the chat under its own rule (../a2ui/links.ts)
 *   ui/message                        shown to the person first; only their Send makes it their next message
 *   tools/call                        refused: a View cannot call tools in Bee Flow (yet)
 *   ping                              answered; any other request gets "method not found"
 *
 * The network the View declared works only behind the sandbox proxy (SANDBOX_ORIGIN); in a srcdoc frame it has none,
 * and the label says so.
 */
import { useMemo, useRef, useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, TEXT_SM } from '@/ui/cx';
import { openableUrl, openA2uiUrl } from '../a2ui/links';
import type { NodeProps } from '../a2ui/nodeProps';
import { useA2uiEnv } from '../a2ui/renderEnv';
import { buildMcpAppDoc } from './frameDocument';
import { readHostStyle } from './frameKit';
import { declaredNetworkOf, MAX_FRAME_HEIGHT, parseViewMessage, viewMessageText, type JsonRpcId, type ViewMessage } from './frameMessages';
import { actionButton, useActionGate } from './HtmlFrame';
import { sandboxOrigin } from './sandboxConfig';
import VisualFrame, { type FramePost } from './VisualFrame';

export const MCP_APPS_PROTOCOL_VERSION = '2026-01-26';
const START_HEIGHT = 240;
const METHOD_NOT_FOUND = -32601;
const REFUSED = -32000;

const reply = (post: FramePost, id: JsonRpcId, result: unknown) => post({ jsonrpc: '2.0', id, result });
const fail = (post: FramePost, id: JsonRpcId, code: number, message: string) => post({ jsonrpc: '2.0', id, error: { code, message } });
const notify = (post: FramePost, method: string, params: unknown) => post({ jsonrpc: '2.0', method, params });

/** What the host tells the View about itself in answer to ui/initialize. */
function hostContextOf(locale: string) {
    const style = readHostStyle();
    return {
        theme: style.theme,
        styles: { variables: style.variables },
        displayMode: 'inline',
        availableDisplayModes: ['inline'],
        locale,
        platform: 'web',
        containerDimensions: { maxHeight: MAX_FRAME_HEIGHT },
    };
}

interface Pending { id: JsonRpcId; text: string; post: FramePost }

/** The host side of one View's bridge: its height, the message waiting for the person, and the message handler. */
function useViewBridge({ c, at }: Pick<NodeProps, 'c' | 'at'>, serverName: string) {
    const env = useA2uiEnv();
    const { locale } = useTranslation();
    const [height, setHeight] = useState(START_HEIGHT);
    const [pending, setPending] = useState<Pending | null>(null);
    const fed = useRef(false);
    const mayAct = useActionGate();

    const onRequest = (m: Extract<ViewMessage, { kind: 'request' }>, post: FramePost) => {
        switch (m.method) {
            case 'ui/initialize':
                return reply(post, m.id, {
                    protocolVersion: MCP_APPS_PROTOCOL_VERSION,
                    hostInfo: { name: 'Bee Flow', version: '1' },
                    hostCapabilities: { openLinks: {} },
                    hostContext: hostContextOf(locale),
                });
            case 'ping':
                return reply(post, m.id, {});
            case 'ui/open-link': {
                const url = openableUrl(m.params.url);
                if (!url) return fail(post, m.id, REFUSED, 'Only http, https and mailto links open.');
                openA2uiUrl(url);
                return reply(post, m.id, {});
            }
            case 'ui/message': {
                const text = viewMessageText(m.params);
                if (!text || pending || !env.canSend || !mayAct()) return fail(post, m.id, REFUSED, 'The message was not sent.');
                return setPending({ id: m.id, text, post });
            }
            case 'tools/call':
                return fail(post, m.id, REFUSED, 'An app cannot call tools in Bee Flow.');
            default:
                return fail(post, m.id, METHOD_NOT_FOUND, `Method not supported: ${m.method}`);
        }
    };

    const onNotification = (m: Extract<ViewMessage, { kind: 'notification' }>, post: FramePost) => {
        if (m.method === 'ui/notifications/initialized' && !fed.current) {
            fed.current = true;
            notify(post, 'ui/notifications/tool-input', { arguments: c.toolInput ?? {} });
            if (c.toolResult && typeof c.toolResult === 'object') notify(post, 'ui/notifications/tool-result', c.toolResult);
        } else if (m.method === 'ui/notifications/size-changed') {
            const h = m.params.height;
            if (typeof h === 'number' && Number.isFinite(h) && h > 0) setHeight(Math.min(Math.ceil(h), MAX_FRAME_HEIGHT));
        }
    };

    const onMessage = (data: unknown, post: FramePost) => {
        const m = parseViewMessage(data);
        if (!m) return;
        if (m.kind === 'request') onRequest(m, post);
        else onNotification(m, post);
    };

    const decide = (send: boolean) => {
        if (!pending) return;
        if (send && env.canSend) {
            env.sendEvent(actionButton(c.id, { type: 'action', name: 'app_message', context: { app: serverName }, message: pending.text }), at);
            reply(pending.post, pending.id, {});
        } else {
            fail(pending.post, pending.id, REFUSED, 'The person did not send the message.');
        }
        setPending(null);
    };

    return { height, pending, onMessage, decide };
}

/** The message a View wants to send, shown to the person with Send and Cancel. */
function MessageConfirm({ text, decide }: { text: string; decide: (send: boolean) => void }) {
    const { t } = useTranslation();
    const label = t('rich_visuals.frame.message_title', 'The app wants to send this message for you');
    return (
        <div role="group" aria-label={label} data-testid="mcp-app-message"
            className="flex flex-col gap-2 rounded-[var(--ui-radius-lg)] border border-[var(--ui-border)] p-3">
            <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{label}</span>
            <q className="whitespace-pre-wrap">{text}</q>
            <div className="flex gap-2">
                <Button size="sm" variant="primary" onClick={() => decide(true)}>{t('rich_visuals.frame.message_send', 'Send')}</Button>
                <Button size="sm" variant="secondary" onClick={() => decide(false)}>{t('rich_visuals.frame.message_cancel', 'Cancel')}</Button>
            </div>
        </div>
    );
}

export function A2uiMcpApp({ c, at, shell }: NodeProps) {
    const { t } = useTranslation();
    const str = (v: unknown, fallback = '') => (typeof v === 'string' && v.trim() ? v : fallback);
    const serverName = str(c.serverName, 'MCP');
    const title = str(c.title, str(c.toolName, 'App'));
    const html = str(c.html);
    const network = useMemo(() => declaredNetworkOf(c), [c]);
    const proxied = sandboxOrigin() !== null;
    const doc = useMemo(() => buildMcpAppDoc(html, proxied ? network : null), [html, proxied, network]);
    const bridge = useViewBridge({ c, at }, serverName);
    const declared = [...network.connectDomains, ...network.resourceDomains];

    return (
        <figure {...shell.aria} data-testid="a2ui-mcp-app" className={cx('m-0 flex min-w-0 flex-col gap-1.5', shell.className)}>
            <figcaption className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>
                {t('rich_visuals.frame.app_label', 'App from {server}', { server: serverName })}
                {!proxied && declared.length > 0 && (
                    <span data-testid="mcp-app-network-note" className="block">
                        {t('rich_visuals.frame.network_blocked', 'This app asks for network access ({domains}); it is not available here.', { domains: declared.join(', ') })}
                    </span>
                )}
            </figcaption>
            <VisualFrame title={title} doc={doc} height={bridge.height} network={network} onMessage={bridge.onMessage} />
            {bridge.pending && <MessageConfirm text={bridge.pending.text} decide={bridge.decide} />}
        </figure>
    );
}
