/**
 * The React runtime INSIDE the sandboxed frame of a `react-component` block.
 *
 * Never imported by the app: vite.cmsReactRuntime.mjs bundles this file (with
 * React 19 from agent-hub's own node_modules, production build, minified) into
 * one IIFE and hands the text to the renderer as `virtual:cms-react-runtime`.
 * The renderer inlines it into the frame's srcdoc, so a visitor's browser
 * fetches React from nobody: no CDN, no import map.
 *
 * The frame document then calls
 *
 *     __bfReactMount(function (module, exports, require) { COMPILED }, PROPS, OPTS)
 *
 * where COMPILED is the CommonJS body compileReactBlock (shared/cmsReact)
 * produced from the author's TSX. `require` resolves exactly ALLOWED_IMPORTS
 * and nothing else.
 *
 * Messages (the parent accepts only those from its own frame):
 *   frame -> parent  { type: 'bf-react-resize', height }
 *                    { type: 'bf-react-error', message, stack? }   (any error of the frame)
 *                    { type: 'bf-react-render-failed', message }   (the component failed to draw or load)
 *                    { type: 'bf-react-drawn' }                   (it drew without a render error)
 *                    { type: 'bf-react-event', event, value, id }  sealed only: the component's emit()
 *                    { type: 'bf-react-log', level, text }  sealed with OPTS.log only: each
 *                        console.error / console.warn line and each reported error
 *                        (at most 50, each cut to 500 characters)
 *   parent -> frame  { type: 'bf-react-props', props }  re-render, state kept
 *                    { type: 'bf-react-result', id, ok }  sealed only: how an emit() ended
 *                    { type: 'bf-react-fonts', css }      sealed only: the app fonts, read by the host
 *
 * Sealed (OPTS.sealed, App Studio's react_block): the document holds no props, so
 * nothing renders until the first `bf-react-props` arrives, and the component gets
 * one more prop, `emit(event, value)`, which posts a `bf-react-event`. The parent
 * decides what an event may do (only the block's declared events, size-capped).
 * emit() returns a promise of `{ ok }` that the parent's `bf-react-result` for the
 * same id settles: one boolean, never the action's data. It never rejects (a block
 * that ignores it, as every block did before, sees no unhandled rejection) and
 * settles `{ ok: false }` by itself after a time-out, or at once when too many are
 * still open, so a block never waits for ever (./emitter.ts).
 * Before the component's code runs, ./seal.ts takes away WebRTC and nested frames.
 *
 * Errors: render errors land in an error boundary; window errors and unhandled
 * rejections are reported too. In 'editor' mode the frame shows the message
 * and stack; in 'public' mode it renders nothing (the frame collapses to 0).
 */
import { ALLOWED_IMPORTS } from '@shared/cmsReact/compile.mjs';
import { makeMount, REACT_MODULES } from './mountCore';

/** Exactly the modules the compiler lets through: one list, the shared one. */
const MODULES: Record<string, unknown> = Object.fromEntries(ALLOWED_IMPORTS.map((name) => [name, REACT_MODULES[name]]));

function requireModule(name: string): unknown {
    if (Object.prototype.hasOwnProperty.call(MODULES, name) && MODULES[name] !== undefined) return MODULES[name];
    throw new Error(`"${name}" is not available in a React component block. It may import only: ${ALLOWED_IMPORTS.join(', ')}.`);
}

window.__bfReactMount = makeMount((name) => requireModule(name));
