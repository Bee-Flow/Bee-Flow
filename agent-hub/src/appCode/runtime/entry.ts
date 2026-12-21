/**
 * The runtime INSIDE the sealed frame of an App Studio code component. Never imported by the app:
 * vite.appCodeRuntime.mjs bundles this file into one IIFE (`virtual:app-code-runtime`), which the
 * host (CodeComponentHost.tsx) inlines into the frame, as the react_block's frame does with its
 * runtime. The mount, its messages and its seal are the react_block's (mountCore.ts); what differs
 * is what the component's bundle may require:
 *
 *   react, react/jsx-runtime, react-dom, react-dom/client   React 19, as the react_block has it
 *   @beeflow/app       emit, query, useVariable, navigate, t and useTheme (../app), over one bridge
 *                      per frame (../app/bridge.ts) to the app page's broker
 *   @beeflow/ui        VirtualTable, Button, TextField, SelectField, CheckboxField (../ui)
 *   @tanstack/react-virtual                                 pinned (3), the vendor in this frame
 *
 * The list is the server's frame modules (server/appStudio/code/vendorPackage.mts): a build only
 * lets through what this frame provides, and anything else here is refused with a sentence.
 */
import * as ReactVirtual from '@tanstack/react-virtual';
import { makeMount, REACT_MODULES } from '@/marketing/reactBlock/runtime/mountCore';
import { makeAppModule } from '../app';
import { createBridge } from '../app/bridge';
import * as ui from '../ui';
import { projectRoot, visualJsx } from './parts';
import type { ElementType } from 'react';

/** Every module a code component may require in this frame. Nothing is exported: the bundle is a bare IIFE. */
const APP_CODE_FRAME_MODULES: readonly string[] = Object.freeze([
    'react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', '@beeflow/app', '@beeflow/ui', '@tanstack/react-virtual',
]);

const STATIC: Readonly<Record<string, unknown>> = Object.freeze({
    ...REACT_MODULES,
    'react/jsx-runtime': visualJsx,
    '@beeflow/ui': ui,
    '@tanstack/react-virtual': ReactVirtual,
});

// nosemgrep: javascript.browser.security.wildcard-postmessage-configuration.wildcard-postmessage-configuration -- an opaque-origin frame cannot name its parent's origin; a call names a capability of this instance, the app page's broker checks it
const bridge = createBridge((message) => window.parent.postMessage(message, '*'));
window.addEventListener('message', (e: MessageEvent) => {
    if (e.source === window.parent) bridge.receive(e.data);
});

const app = makeAppModule(bridge);

function resolveAppCodeModule(name: string): unknown {
    if (!APP_CODE_FRAME_MODULES.includes(name)) {
        throw new Error(`"${name}" is not available to a code component. It may import only: ${APP_CODE_FRAME_MODULES.join(', ')}, and its own files.`);
    }
    return name === '@beeflow/app' ? app : STATIC[name];
}

const mount = makeMount(resolveAppCodeModule, app.emit);
window.__bfReactMount = (factory, props, opts) => mount((record, exports, resolve) => {
    factory(record, exports, resolve);
    const component = record.exports.default;
    if (typeof component === 'function' || (component && typeof component === 'object' && '$$typeof' in component)) {
        record.exports = { default: projectRoot(component as ElementType, app) };
    }
}, props, opts);
