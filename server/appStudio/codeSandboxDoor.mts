/**
 * App Studio's ONE door to the code sandbox.
 *
 * The sandbox lives with the automations (automation/codeSandbox.js, an isolate per call, and
 * automation/codeSandboxSession.mts, one isolate for many calls of the same code). App Studio is
 * another feature, so every way in from here is an edge between two features, and the layering
 * guard counts them (server/layering.test.js). Two things in App Studio run author code: the
 * `code` step of an action (actionExecutor/steps/code.mts) and the `code` derive rules of a table
 * (derive/deriveCodeSession.mts). Both come through this file, so the edge is one require, in one
 * place, and a move of the sandbox to a lower layer is one line here.
 */

import { createRequire } from 'node:module';
import type { Session, SessionOptions } from '../automation/codeSandboxSession.mts';

const nodeRequire = createRequire(import.meta.url);

type Door = { openSession: (opts: SessionOptions) => Promise<Session>; codeSandbox: () => unknown };

const door = (): Door => nodeRequire('../automation/codeSandboxSession.mts') as Door;

/** The sandbox module (runCode and its companions), loaded when first asked for. */
export function codeSandbox(): unknown {
    return door().codeSandbox();
}

/** A sandbox session: the code compiled once, called per batch. */
export function openCodeSession(opts: SessionOptions): Promise<Session> {
    return door().openSession(opts);
}
