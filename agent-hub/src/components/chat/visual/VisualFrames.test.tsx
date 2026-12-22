/**
 * The two frame renderers (./HtmlFrame.tsx, ./McpAppFrame.tsx) inside a surface: the frame is sandboxed with
 * allow-scripts and nothing else, its document opens with the policy, only its own window is heard, and what it says
 * becomes the person's next message only the way a show_ui button would (or, for an app, after the person agrees).
 */
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { A2uiComponent, A2uiSurface } from '@shared/a2ui/index.mjs';
import { A2uiEnvContext, type A2uiEnv, type NodeAt } from '../a2ui/renderEnv';
import { A2uiHtmlFrame } from './HtmlFrame';
import { A2uiMcpApp, MCP_APPS_PROTOCOL_VERSION } from './McpAppFrame';
import { setSandboxOrigin } from './sandboxConfig';

const AT: NodeAt = { scope: '/', trail: ['root'] };
const SHELL = { aria: {}, className: '' };

function envOf(overrides: Partial<A2uiEnv> = {}): A2uiEnv {
    return {
        surface: { surfaceId: 's1' } as unknown as A2uiSurface,
        model: {},
        locale: 'en',
        setValue: vi.fn(),
        sendEvent: vi.fn(),
        canSend: true,
        ...overrides,
    };
}

function draw(node: React.ReactNode, env: A2uiEnv) {
    render(<A2uiEnvContext.Provider value={env}>{node}</A2uiEnvContext.Provider>);
    const frame = screen.getByTestId('visual-frame') as HTMLIFrameElement;
    return { frame, win: frame.contentWindow! };
}

function fromWindow(source: Window | null, data: unknown) {
    act(() => { window.dispatchEvent(new MessageEvent('message', { data, source })); });
}

const channelOf = (frame: HTMLIFrameElement) => /var CH = "([0-9a-f]+)"/.exec(frame.getAttribute('srcdoc') ?? '')?.[1] ?? '';

afterEach(() => {
    setSandboxOrigin(null);
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('HtmlFrame', () => {
    const visual: A2uiComponent = { id: 'root', component: 'HtmlFrame', title: 'Plans', html: '<button data-bf-action="pick">Pick</button>' };

    it('is sandboxed with allow-scripts only and its document opens with the policy', () => {
        const { frame } = draw(<A2uiHtmlFrame c={visual} at={AT} shell={SHELL} />, envOf());
        expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
        expect(frame.getAttribute('referrerpolicy')).toBe('no-referrer');
        expect(frame.getAttribute('src')).toBeNull();
        expect(frame.getAttribute('srcdoc')!.startsWith('<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy"')).toBe(true);
        expect(frame.title).toBe('Plans');
        expect(screen.getByText('Visual by the AI')).toBeInTheDocument();
    });

    it('turns an action of its own window into the event a button sends', () => {
        const env = envOf();
        const { frame, win } = draw(<A2uiHtmlFrame c={visual} at={AT} shell={SHELL} />, env);
        fromWindow(win, { bf: channelOf(frame), type: 'action', name: 'pick', context: { plan: 'pro' }, message: 'Pro, please' });
        expect(env.sendEvent).toHaveBeenCalledTimes(1);
        const [button, at] = vi.mocked(env.sendEvent).mock.calls[0];
        expect(button).toEqual({ id: 'root', component: 'Button', action: { event: { name: 'pick', context: { plan: 'pro' }, userMessage: 'Pro, please' } } });
        expect(at).toBe(AT);
    });

    it('ignores another window, another channel and a bad shape', () => {
        const env = envOf();
        const { frame, win } = draw(<A2uiHtmlFrame c={visual} at={AT} shell={SHELL} />, env);
        const ch = channelOf(frame);
        fromWindow(window, { bf: ch, type: 'action', name: 'pick', context: {} });
        fromWindow(null, { bf: ch, type: 'action', name: 'pick', context: {} });
        fromWindow(win, { bf: 'guessed', type: 'action', name: 'pick', context: {} });
        fromWindow(win, { bf: ch, type: 'action', name: 'pick', context: { nested: { x: 1 } } });
        expect(env.sendEvent).not.toHaveBeenCalled();
    });

    it('sends nothing while the chat cannot send', () => {
        const busy = envOf({ canSend: false });
        const first = draw(<A2uiHtmlFrame c={visual} at={AT} shell={SHELL} />, busy);
        fromWindow(first.win, { bf: channelOf(first.frame), type: 'action', name: 'pick', context: {} });
        expect(busy.sendEvent).not.toHaveBeenCalled();
    });

    it('lets a burst of clicks through once', () => {
        const env = envOf();
        const { frame, win } = draw(<A2uiHtmlFrame c={visual} at={AT} shell={SHELL} />, env);
        const ch = channelOf(frame);
        for (let i = 0; i < 5; i++) fromWindow(win, { bf: ch, type: 'action', name: 'pick', context: {} });
        expect(env.sendEvent).toHaveBeenCalledTimes(1);
    });

    it('opens a link itself, without an opener, and only http(s) or mailto', () => {
        const open = vi.spyOn(window, 'open').mockReturnValue(null);
        const { frame, win } = draw(<A2uiHtmlFrame c={visual} at={AT} shell={SHELL} />, envOf());
        const ch = channelOf(frame);
        fromWindow(win, { bf: ch, type: 'link', href: 'javascript:alert(1)' });
        expect(open).not.toHaveBeenCalled();
        fromWindow(win, { bf: ch, type: 'link', href: 'https://example.com/docs' });
        expect(open).toHaveBeenCalledWith('https://example.com/docs', '_blank', 'noopener,noreferrer');
    });

    it('takes its height from the bridge, capped', () => {
        const { frame, win } = draw(<A2uiHtmlFrame c={visual} at={AT} shell={SHELL} />, envOf());
        fromWindow(win, { bf: channelOf(frame), type: 'size', height: 99_999 });
        expect(frame.style.height).toBe('2400px');
    });

    it('loads the sandbox proxy when a sandbox host is set, and hands it the document on request', () => {
        setSandboxOrigin('https://sandbox.example.net');
        const { frame, win } = draw(<A2uiHtmlFrame c={visual} at={AT} shell={SHELL} />, envOf());
        expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
        expect(frame.getAttribute('srcdoc')).toBeNull();
        expect(frame.getAttribute('src')).toBe('https://sandbox.example.net/api/sandbox/frame');
        const post = vi.spyOn(win, 'postMessage');
        fromWindow(window, { jsonrpc: '2.0', method: 'ui/notifications/sandbox-proxy-ready' });
        expect(post).not.toHaveBeenCalled();
        fromWindow(win, { jsonrpc: '2.0', method: 'ui/notifications/sandbox-proxy-ready', params: {} });
        fromWindow(win, { jsonrpc: '2.0', method: 'ui/notifications/sandbox-proxy-ready', params: {} });
        expect(post).toHaveBeenCalledTimes(1);
        const [message, target] = post.mock.calls[0] as [{ method: string; params: { html: string; sandbox: string } }, string];
        expect(target).toBe('*');
        expect(message.method).toBe('ui/notifications/sandbox-resource-ready');
        expect(message.params.sandbox).toBe('allow-scripts');
        expect(message.params.html.startsWith('<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy"')).toBe(true);
    });
});

describe('McpApp', () => {
    const app: A2uiComponent = {
        id: 'root', component: 'McpApp', title: 'Flights', serverName: 'travel', resourceUri: 'ui://travel/flights', toolName: 'search_flights',
        html: '<!DOCTYPE html><html><body>app</body></html>',
        toolInput: { from: 'AMS' },
        toolResult: { content: [{ type: 'text', text: '3 flights' }] },
    };
    const networkApp: A2uiComponent = {
        ...app,
        '@metadata': { extensions: { beeflow_mcp_app: { connectDomains: ['https://api.travel.example'], resourceDomains: ['https://api.travel.example'] } } },
    };

    function drawApp(env = envOf(), component = app) {
        const out = draw(<A2uiMcpApp c={component} at={AT} shell={SHELL} />, env);
        const post = vi.spyOn(out.win, 'postMessage');
        const sent = () => post.mock.calls.map(c => c[0] as Record<string, unknown>);
        return { ...out, env, post, sent };
    }

    it('runs a self-contained app with allow-scripts only and no network', () => {
        const { frame } = drawApp();
        expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
        expect(frame.getAttribute('srcdoc')!.startsWith('<!DOCTYPE html><meta http-equiv="Content-Security-Policy"')).toBe(true);
        expect(frame.getAttribute('srcdoc')).toContain("connect-src 'none'");
        expect(screen.getByText('App from travel')).toBeInTheDocument();
        expect(screen.queryByTestId('mcp-app-network-note')).not.toBeInTheDocument();
    });

    it('shows the required network once and skips the frame when the sandbox is disabled', () => {
        render(<A2uiEnvContext.Provider value={envOf()}><A2uiMcpApp c={networkApp} at={AT} shell={SHELL} /></A2uiEnvContext.Provider>);
        expect(screen.getByRole('status')).toHaveTextContent('This app asks for network access (https://api.travel.example); it is not available here.');
        expect(screen.queryByTestId('visual-frame')).not.toBeInTheDocument();
    });

    it('shows a status without running the app inline when the configured sandbox cannot load', () => {
        vi.useFakeTimers();
        setSandboxOrigin('https://sandbox.example.net');
        const { win, post } = drawApp(envOf(), networkApp);
        fromWindow(win, { jsonrpc: '2.0', id: 1, method: 'ui/initialize' });
        expect(post).not.toHaveBeenCalled();
        act(() => vi.advanceTimersByTime(10_000));
        expect(screen.getByRole('status')).toHaveTextContent('The secure frame could not load');
        expect(screen.queryByTestId('visual-frame')).not.toBeInTheDocument();
    });

    it('answers ui/initialize and then sends the tool input and result once', () => {
        const { win, sent } = drawApp();
        fromWindow(win, { jsonrpc: '2.0', id: 1, method: 'ui/initialize', params: {} });
        expect(sent()[0]).toMatchObject({ jsonrpc: '2.0', id: 1, result: { protocolVersion: MCP_APPS_PROTOCOL_VERSION, hostContext: { displayMode: 'inline' } } });
        fromWindow(win, { jsonrpc: '2.0', method: 'ui/notifications/initialized' });
        fromWindow(win, { jsonrpc: '2.0', method: 'ui/notifications/initialized' });
        expect(sent().slice(1)).toEqual([
            { jsonrpc: '2.0', method: 'ui/notifications/tool-input', params: { arguments: { from: 'AMS' } } },
            { jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: { content: [{ type: 'text', text: '3 flights' }] } },
        ]);
    });

    it('sends only standard MCP Apps theme variables during initialization', () => {
        const theme = document.createElement('style');
        theme.textContent = ':root { --ui-text: #17365e; --ui-accent: #0465ba; --ui-on-primary: #ffffff; }';
        document.head.append(theme);
        try {
            const { win, sent } = drawApp();
            fromWindow(win, { jsonrpc: '2.0', id: 1, method: 'ui/initialize' });
            expect(sent()[0]).toMatchObject({
                result: { hostContext: { styles: { variables: { '--color-text-primary': '#17365e' } } } },
            });
            expect(sent()[0]).not.toHaveProperty(['result', 'hostContext', 'styles', 'variables', '--color-accent']);
            expect(sent()[0]).not.toHaveProperty(['result', 'hostContext', 'styles', 'variables', '--color-on-accent']);
        } finally {
            theme.remove();
        }
    });

    it('refuses tools/call and unknown methods, and hears no other window', () => {
        const { win, sent } = drawApp();
        fromWindow(win, { jsonrpc: '2.0', id: 'a', method: 'tools/call', params: { name: 'book', arguments: {} } });
        fromWindow(win, { jsonrpc: '2.0', id: 'b', method: 'resources/read', params: {} });
        fromWindow(window, { jsonrpc: '2.0', id: 'c', method: 'ui/initialize', params: {} });
        expect(sent()).toEqual([
            { jsonrpc: '2.0', id: 'a', error: { code: -32000, message: 'An app cannot call tools in Bee Flow.' } },
            { jsonrpc: '2.0', id: 'b', error: { code: -32601, message: 'Method not supported: resources/read' } },
        ]);
    });

    it('sends ui/message only after the person agrees', async () => {
        const user = userEvent.setup();
        const { win, env, sent } = drawApp();
        fromWindow(win, { jsonrpc: '2.0', id: 7, method: 'ui/message', params: { role: 'user', content: [{ type: 'text', text: 'Book the 9:40' }] } });
        expect(env.sendEvent).not.toHaveBeenCalled();
        expect(screen.getByTestId('mcp-app-message')).toHaveTextContent('Book the 9:40');
        await user.click(screen.getByRole('button', { name: 'Send' }));
        expect(env.sendEvent).toHaveBeenCalledTimes(1);
        expect(vi.mocked(env.sendEvent).mock.calls[0][0]).toEqual({
            id: 'root', component: 'Button', action: { event: { name: 'app_message', context: { app: 'travel' }, userMessage: 'Book the 9:40' } },
        });
        expect(sent()).toEqual([{ jsonrpc: '2.0', id: 7, result: {} }]);
        expect(screen.queryByTestId('mcp-app-message')).toBeNull();
    });

    it('tells the app when the person cancels', async () => {
        const user = userEvent.setup();
        const { win, env, sent } = drawApp();
        fromWindow(win, { jsonrpc: '2.0', id: 8, method: 'ui/message', params: { role: 'user', content: [{ type: 'text', text: 'Pay now' }] } });
        await user.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(env.sendEvent).not.toHaveBeenCalled();
        expect(sent()).toEqual([{ jsonrpc: '2.0', id: 8, error: { code: -32000, message: 'The person did not send the message.' } }]);
    });

    it('shows the exact link outside the frame and only opens it after an explicit click', async () => {
        const user = userEvent.setup();
        const open = vi.spyOn(window, 'open').mockReturnValue(null);
        const { win, sent } = drawApp();
        fromWindow(win, { jsonrpc: '2.0', id: 1, method: 'ui/open-link', params: { url: 'javascript:alert(1)' } });
        fromWindow(win, { jsonrpc: '2.0', id: 2, method: 'ui/open-link', params: { url: 'https://travel.example/booking' } });
        fromWindow(win, { jsonrpc: '2.0', id: 3, method: 'ui/open-link', params: { url: 'https://other.example/' } });
        expect(open).not.toHaveBeenCalled();
        expect(screen.getByTestId('mcp-app-link')).toHaveTextContent('https://travel.example/booking');
        expect(sent()[0]).toMatchObject({ id: 1, error: { code: -32000 } });
        expect(sent()[1]).toMatchObject({ id: 3, error: { code: -32000 } });
        await user.click(screen.getByRole('button', { name: 'Open link' }));
        expect(open).toHaveBeenCalledTimes(1);
        expect(open).toHaveBeenCalledWith('https://travel.example/booking', '_blank', 'noopener,noreferrer');
        expect(sent()[2]).toEqual({ jsonrpc: '2.0', id: 2, result: {} });
        expect(screen.queryByTestId('mcp-app-link')).not.toBeInTheDocument();
    });

    it('rejects relative links and embedded credentials, and honours cancellation', async () => {
        const user = userEvent.setup();
        const open = vi.spyOn(window, 'open').mockReturnValue(null);
        const { win, sent } = drawApp();
        for (const url of ['/settings', '//other.example', 'https://company.example@other.example', 'file:///test']) {
            fromWindow(win, { jsonrpc: '2.0', id: 1, method: 'ui/open-link', params: { url } });
        }
        expect(screen.queryByTestId('mcp-app-link')).not.toBeInTheDocument();
        fromWindow(win, { jsonrpc: '2.0', id: 2, method: 'ui/open-link', params: { url: 'mailto:team@example.org' } });
        await user.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(open).not.toHaveBeenCalled();
        expect(sent()).toHaveLength(5);
        expect(sent().every(message => message.error)).toBe(true);
    });
});
