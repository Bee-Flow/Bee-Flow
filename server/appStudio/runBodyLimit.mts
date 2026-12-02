/**
 * The body limit of the action routes of an App Studio app: what a click, a server step, a
 * background start or a browse step may send (routes/studioAppsRun.js, routes/studioAppBackground.js,
 * routes/studioAppBrowse.js, the public /step in routes/studioAppPublic.js), and what an MCP test run
 * or a saved test may carry as its scope (mcpRunActionPolicy.mts, actionTests/mockStep.mts), so a
 * test accepts what the app accepts.
 *
 *   STUDIO_APP_RUN_BODY_BYTES         signed-in routes and MCP/test scopes, default 1 MB
 *   STUDIO_APP_PUBLIC_RUN_BODY_BYTES  the public page's /step, default 256 KB, never above the first
 *
 * 0 means no limit of its own: the app-level JSON parser (boot/httpMiddleware.js, 20 MB) still
 * bounds the body. The browser sends a step only the variables it reads
 * (agent-hub runtime/actionRunner/scopeVars.ts), so what reaches the limit is a value a step
 * really reads: a long list kept in a variable, a large form field, a big row.
 *
 * A refusal is a 413 with code `body_too_large` that names the largest part (the variable, the
 * form field, the row) and both sizes, so the app can say what is too big and the owner what to
 * change.
 */

import { createRequire } from 'node:module';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

import { envInt } from '../utils/envNumber.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');

export const RUN_BODY_ENV = 'STUDIO_APP_RUN_BODY_BYTES';
export const PUBLIC_RUN_BODY_ENV = 'STUDIO_APP_PUBLIC_RUN_BODY_BYTES';
export const DEFAULT_RUN_BODY_BYTES = 1024 * 1024;
export const DEFAULT_PUBLIC_RUN_BODY_BYTES = 256 * 1024;
/** The app-level JSON parser's limit (boot/httpMiddleware.js): the bound when a limit here is 0. */
export const APP_JSON_LIMIT_BYTES = 20 * 1024 * 1024;
export const BODY_TOO_LARGE = 'body_too_large';

const MAX_NAME_CHARS = 60;

type Obj = Record<string, unknown>;
const isObject = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The signed-in limit in bytes, or null for no limit of its own. Read per call, so a test can set it. */
export function runBodyLimit(): number | null {
    const n = envInt(RUN_BODY_ENV, DEFAULT_RUN_BODY_BYTES, { min: 0 });
    return n === 0 ? null : n;
}

/** The public page's limit: its own setting, never above the signed-in one. null: no limit of its own. */
export function publicRunBodyLimit(): number | null {
    const own = envInt(PUBLIC_RUN_BODY_ENV, DEFAULT_PUBLIC_RUN_BODY_BYTES, { min: 0 });
    const signedIn = runBodyLimit();
    if (own === 0) return signedIn;
    return signedIn === null ? own : Math.min(own, signedIn);
}

/** The bound a scope or a mock of an MCP run or a saved test has: the signed-in limit, else the app-level one. */
export function scopeBodyLimit(): number {
    return runBodyLimit() ?? APP_JSON_LIMIT_BYTES;
}

/** Bytes as people read them: "80 KB", "2.1 MB". */
export function formatBytes(bytes: number): string {
    if (bytes >= 1000 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`;
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function sizeOf(value: unknown): number {
    try { return Buffer.byteLength(JSON.stringify(value) ?? '', 'utf8'); } catch { return Number.POSITIVE_INFINITY; }
}

/** The largest entry of a bag: its key and size. */
function largestEntry(bag: Obj): { key: string; bytes: number } | null {
    let best: { key: string; bytes: number } | null = null;
    for (const [key, value] of Object.entries(bag)) {
        const bytes = sizeOf(value);
        if (!best || bytes > best.bytes) best = { key, bytes };
    }
    return best;
}

export type Oversize = {
    /** The whole body. */
    bytes: number;
    limit: number;
    /** The top-level key that holds most of it (vars, formValues, item, …). */
    part: string | null;
    /** Inside a bag part: the entry that holds most of it (a variable or form field name). */
    name: string | null;
    /** The size of `name` when there is one, else of `part`. */
    partBytes: number;
};

/** What makes `body` larger than `limit`, or null when it fits (or there is no limit). */
export function oversize(body: unknown, limit: number | null): Oversize | null {
    if (limit === null || !isObject(body)) return null;
    const bytes = sizeOf(body);
    if (bytes <= limit) return null;
    const top = largestEntry(body);
    if (!top) return { bytes, limit, part: null, name: null, partBytes: bytes };
    const inner = isObject(body[top.key]) ? largestEntry(body[top.key] as Obj) : null;
    return {
        bytes, limit, part: top.key,
        name: inner ? inner.key.slice(0, MAX_NAME_CHARS) : null,
        partBytes: inner ? inner.bytes : top.bytes,
    };
}

/** The sentence of a refusal, in English for an API caller; the app shows its own words from the fields. */
export function oversizeMessage(o: Oversize): string {
    const size = formatBytes(Number.isFinite(o.partBytes) ? o.partBytes : o.bytes);
    const max = formatBytes(o.limit);
    if (o.part === 'vars' && o.name) return `The variable "${o.name}" is ${size}; an action can send at most ${max}. Load long lists inside the action with a query instead of keeping them in a variable.`;
    if (o.part === 'formValues' && o.name) return `The form field "${o.name}" is ${size}; an action can send at most ${max}.`;
    if (o.part === 'item') return `The row this action runs for is ${size}; an action can send at most ${max}.`;
    const total = formatBytes(Number.isFinite(o.bytes) ? o.bytes : o.limit + 1);
    return `This action sends ${total}; an action can send at most ${max}.`;
}

/** The 413 answer's body: the sentence, the stable code, and what was too big. */
export function oversizeBody(o: Oversize): Obj {
    return {
        error: oversizeMessage(o), code: BODY_TOO_LARGE,
        part: o.part, name: o.name,
        bytes: Number.isFinite(o.partBytes) ? o.partBytes : null,
        total: Number.isFinite(o.bytes) ? o.bytes : null,
        limit: o.limit,
    };
}

/**
 * The 413 body for the route's own parser refusing a body before it was read (it only runs
 * where no app-level parser ran first, as in tests): the whole size and the limit, no part.
 */
export function parserOversizeBody(err: { length?: unknown; limit?: unknown }, limit: number | null): Obj {
    const max = typeof err.limit === 'number' ? err.limit : (limit ?? APP_JSON_LIMIT_BYTES);
    const bytes = typeof err.length === 'number' ? err.length : max + 1;
    return oversizeBody({ bytes, limit: max, part: null, name: null, partBytes: bytes });
}

export type BodyLimit = {
    /** express.json with the limit of the moment (the app-level limit when it is 0). */
    jsonBody: RequestHandler;
    /** Measures the parsed body: an app-level parser with a larger limit may have run first. */
    guard: RequestHandler;
    /** For the router's error handler: the 413 body of a parser refusal. */
    parserRefusal: (err: { length?: unknown; limit?: unknown }) => Obj;
};

/** The parser and the guard of one limit (`limitOf` is read per request). */
export function bodyLimit(limitOf: () => number | null): BodyLimit {
    const parsers = new Map<number, RequestHandler>();
    const parserFor = (limit: number): RequestHandler => {
        let parser = parsers.get(limit);
        if (!parser) { parser = express.json({ limit }); parsers.set(limit, parser); }
        return parser;
    };
    // Named like express.json's own parser, so a route's middleware order reads the same.
    function jsonParser(req: Request, res: Response, next: NextFunction): void {
        parserFor(limitOf() ?? APP_JSON_LIMIT_BYTES)(req, res, next);
    }
    function bodySizeGuard(req: Request, res: Response, next: NextFunction): void {
        const o = oversize(req.body, limitOf());
        if (o) { res.status(413).json(oversizeBody(o)); return; }
        next();
    }
    return { jsonBody: jsonParser, guard: bodySizeGuard, parserRefusal: (err) => parserOversizeBody(err, limitOf()) };
}
