/**
 * The JSON parser and the size guard of an App Studio action route, for one of the limits in
 * runBodyLimit.mts (routes/studioAppsRun.js, routes/studioAppBrowse.js, routes/studioAppPublic.js).
 * Kept apart from the limits themselves: those are also compiled by the browser build, which
 * has no HTTP framework types.
 */

import { createRequire } from 'node:module';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

import { APP_JSON_LIMIT_BYTES, oversize, oversizeBody, parserOversizeBody } from './runBodyLimit.mts';

const nodeRequire = createRequire(import.meta.url);
const express = nodeRequire('express') as typeof import('express');

export type BodyLimit = {
    /** express.json with the limit of the moment (the app-level limit when it is 0). */
    jsonBody: RequestHandler;
    /** Measures the parsed body: an app-level parser with a larger limit may have run first. */
    guard: RequestHandler;
    /** For the router's error handler: the 413 body of a parser refusal. */
    parserRefusal: (err: { length?: unknown; limit?: unknown }) => Record<string, unknown>;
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
