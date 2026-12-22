/**
 * The sandbox proxy page of rich visuals in chat: GET /api/sandbox/frame, served ONLY on the separate sandbox host an
 * operator configured (SANDBOX_ORIGIN, e.g. https://sandbox.example.com). Without it, or on any other host, the route
 * answers 404 and the chat draws its frames as srcdoc documents with no network at all
 * (agent-hub/src/components/chat/visual/).
 *
 * The page is the MCP Apps "sandbox proxy" (SEP-1865): the chat frames it with sandbox="allow-scripts", it announces
 * itself (`ui/notifications/sandbox-proxy-ready`), receives the document to show (`ui/notifications/sandbox-resource-
 * ready`), draws it in an inner frame (sandbox="allow-scripts", srcdoc) and relays every other message between the
 * chat and that frame, never the `ui/notifications/sandbox-*` ones. It holds no data and sets no cookie.
 *
 * What the page itself enforces, by header (the inner srcdoc frame inherits this policy):
 *   - Content-Security-Policy: nothing but inline script and style, data:/blob: images, fonts and media, plus the
 *     origins an MCP App declared (`connect` / `resource` query values, validated like the server validated them:
 *     core/conversation/mcpAppHost.mts cspOrigin, at most 16 each); `frame-ancestors` lists the web app and any
 *     embedding origins that the operator explicitly trusts;
 *   - no caching, no referrer, no sniffing, no camera, microphone or location.
 *
 * Open on purpose (auth/openRoutes.js): the frame carries no session (it is another host), and the page is the same
 * static text for everyone.
 */

import { createRequire } from 'node:module';
import type { Request, Response, Router } from 'express';
import { sandboxOrigin, sandboxFrameAncestors } from '../core/conversation/sandboxOrigin.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');
const log = nodeRequire('../telemetry/log') as { warn: (msg: string) => void };
const { cspOrigin } = nodeRequire('../core/conversation/mcpAppHost.mts') as typeof import('../core/conversation/mcpAppHost.mts');

export { sandboxOrigin };

const MAX_DOMAINS = 16;
const MAX_QUERY_CHARS = 4096;

/** The relay, as plain text: it holds no secret and is the same for every visitor. */
export const PROXY_SCRIPT = `(function () {
  var inner = null;
  var SANDBOX = 'ui/notifications/sandbox-';
  function isSandboxNote(d) { return !!d && typeof d.method === 'string' && d.method.indexOf(SANDBOX) === 0; }
  function build(params) {
    if (inner || !params || typeof params.html !== 'string') return;
    var f = document.createElement('iframe');
    f.setAttribute('sandbox', 'allow-scripts');
    f.setAttribute('referrerpolicy', 'no-referrer');
    f.setAttribute('title', typeof params.title === 'string' ? params.title.slice(0, 120) : 'Visual');
    f.srcdoc = params.html;
    document.body.appendChild(f);
    inner = f;
  }
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (e.source === window.parent) {
      if (isSandboxNote(d)) { if (d.method === SANDBOX + 'resource-ready') build(d.params); return; }
      if (inner && inner.contentWindow) inner.contentWindow.postMessage(d, '*');
    } else if (inner && e.source === inner.contentWindow && !isSandboxNote(d)) {
      window.parent.postMessage(d, '*');
    }
  });
  window.parent.postMessage({ jsonrpc: '2.0', method: SANDBOX + 'proxy-ready', params: {} }, '*');
})();`;

const PAGE = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Bee Flow sandbox</title>`
    + '<style>html,body{margin:0;padding:0;height:100%;overflow:hidden;background:transparent}'
    + 'iframe{display:block;width:100%;height:100%;border:0}</style></head>'
    + `<body><script>${PROXY_SCRIPT}</script></body></html>`;

function originList(raw: unknown, protocols: readonly string[]): string[] | null {
    if (raw === undefined || raw === '') return [];
    if (typeof raw !== 'string' || raw.length > MAX_QUERY_CHARS) return null;
    const out: string[] = [];
    for (const part of raw.split(',')) {
        const origin = cspOrigin(part.trim(), protocols);
        if (!origin) return null;
        if (!out.includes(origin)) out.push(origin);
    }
    return out.length > MAX_DOMAINS ? null : out;
}

/** The page's policy: inline code, declared network origins and trusted frame ancestors. */
export function proxyCsp(connect: string[], resource: string[], ancestors: string[]): string {
    const res = resource.join(' ');
    const with_ = (base: string) => (res ? `${base} ${res}` : base);
    return [
        "default-src 'none'",
        with_("script-src 'unsafe-inline'"),
        with_("style-src 'unsafe-inline'"),
        with_('img-src data: blob:'),
        with_('font-src data:'),
        with_('media-src data: blob:'),
        `connect-src ${connect.length ? connect.join(' ') : "'none'"}`,
        "frame-src 'none'",
        "child-src 'none'",
        "worker-src 'none'",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'none'",
        `frame-ancestors ${ancestors.length ? ancestors.join(' ') : "'none'"}`,
    ].join('; ');
}

function hostOf(req: Request): string {
    return (req.get('host') ?? '').toLowerCase();
}

export function makeSandboxFrameRouter(env: NodeJS.ProcessEnv = process.env): Router {
    const router = express.Router();
    router.get('/frame', (req: Request, res: Response) => {
        const origin = sandboxOrigin(env);
        if (!origin || hostOf(req) !== new URL(origin).host) {
            res.status(404).type('text/plain').send('Not found');
            return;
        }
        const connect = originList(req.query.connect, ['https:', 'wss:']);
        const resource = originList(req.query.resource, ['https:']);
        if (!connect || !resource) {
            res.status(400).type('text/plain').send('Bad network list');
            return;
        }
        const ancestors = sandboxFrameAncestors(env);
        if (!ancestors.length) log.warn('[SandboxFrame] No trusted frame ancestors are configured for the sandbox page');
        res.set({
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Security-Policy': proxyCsp(connect, resource, ancestors),
            'Cache-Control': 'no-store',
            'Referrer-Policy': 'no-referrer',
            'X-Content-Type-Options': 'nosniff',
            'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), clipboard-read=(), payment=(), usb=()',
        });
        res.removeHeader('X-Frame-Options');
        res.send(PAGE);
    });
    return router;
}

export const sandboxFrameRouter: Router = makeSandboxFrameRouter();
