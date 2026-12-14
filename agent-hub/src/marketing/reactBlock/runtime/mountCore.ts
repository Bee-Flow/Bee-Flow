/**
 * The mount every sealed or site frame runs: the error boundary, the height report, the props
 * message, the emitter and the seal. A frame's entry decides only which modules compiled code may
 * require (`makeMount(resolve)`): ./entry.ts the React of a website or react_block frame,
 * src/appCode/runtime/entry.ts that plus the two Bee Flow modules of a code component.
 * The protocol is described in ./entry.ts.
 */
import * as React from 'react';
import * as ReactDOM from 'react-dom';
import * as ReactDOMClient from 'react-dom/client';
import * as JsxRuntime from 'react/jsx-runtime';
import { createEmitter } from './emitter';
import { sealWindow } from './seal';

type Mode = 'public' | 'editor';
type Props = Record<string, unknown>;
interface MountOptions { mode?: string; sealed?: boolean; log?: boolean }
type ModuleRecord = { exports: Record<string, unknown> };
type Factory = (module: ModuleRecord, exports: Record<string, unknown>, require: (name: string) => unknown) => void;

type Require = (name: string) => unknown;
type Emit = ReturnType<typeof createEmitter>['emit'];
/** The modules a frame provides: called once per mount with that mount's emit, then asked per name. */
export type ResolveModule = (name: string, emit: Emit) => unknown;
export type Mount = (factory: Factory, props: unknown, opts?: MountOptions) => void;

declare global {
    interface Window { __bfReactMount?: Mount }
}

const MAX_MESSAGE = 2000;
const MAX_STACK = 8000;

/** react/jsx-dev-runtime has no jsxDEV in a production build; the compiler never emits it, an author may import it. */
const jsxDevRuntime = {
    Fragment: JsxRuntime.Fragment,
    jsxDEV: (type: React.ElementType, props: Props, key?: React.Key, isStatic?: boolean) =>
        (isStatic ? JsxRuntime.jsxs : JsxRuntime.jsx)(type, props, key),
};

/** React 19 as a frame provides it to compiled code. */
export const REACT_MODULES: Readonly<Record<string, unknown>> = Object.freeze({
    react: React,
    'react/jsx-runtime': JsxRuntime,
    'react/jsx-dev-runtime': jsxDevRuntime,
    'react-dom': ReactDOM,
    'react-dom/client': ReactDOMClient,
});

/** The parent is opaque to this frame (no allow-same-origin), so the target origin can only be '*'; nothing secret is sent. */
function post(message: Record<string, unknown>): void {
    // nosemgrep: javascript.browser.security.wildcard-postmessage-configuration.wildcard-postmessage-configuration -- an opaque-origin frame cannot name its parent's origin; it sends only its height and error text
    window.parent.postMessage(message, '*');
}

function describeError(err: unknown): { message: string; stack: string } {
    const e = err as { message?: unknown; stack?: unknown } | null;
    const message = String(e && typeof e === 'object' && 'message' in e ? e.message : err).slice(0, MAX_MESSAGE);
    const stack = e && typeof e === 'object' && typeof e.stack === 'string' ? e.stack.slice(0, MAX_STACK) : '';
    return { message, stack };
}

const MAX_LOG_LINES = 50;
const MAX_LOG_TEXT = 500;
/** Set by mount when OPTS.log asks for the console: posts one `bf-react-log` line. */
let logLine: ((level: 'error' | 'warn', text: string) => void) | null = null;

/** One console argument as text: a string as it is, an error by its message, anything else as JSON. */
function logText(arg: unknown): string {
    if (typeof arg === 'string') return arg;
    if (arg instanceof Error) return arg.message;
    try {
        const json = JSON.stringify(arg);
        return json === undefined ? String(arg) : json;
    } catch {
        return String(arg);
    }
}

/** Forward console.error and console.warn to the parent, capped; the console itself keeps working. */
function forwardConsole(): void {
    let sent = 0;
    logLine = (level, text) => {
        if (sent >= MAX_LOG_LINES) return;
        sent += 1;
        post({ type: 'bf-react-log', level, text: text.slice(0, MAX_LOG_TEXT) });
    };
    for (const level of ['error', 'warn'] as const) {
        const original = console[level].bind(console);
        console[level] = (...args: unknown[]) => {
            logLine?.(level, args.map(logText).join(' '));
            original(...args);
        };
    }
}

function reportError(err: unknown): void {
    const { message, stack } = describeError(err);
    post(stack ? { type: 'bf-react-error', message, stack } : { type: 'bf-react-error', message });
    logLine?.('error', message);
}

/**
 * A failed draw, apart from any other error of the frame (a window error, a rejected promise, a
 * failed emit): the boundary caught a render error, or the component could not be loaded. The page
 * shows "could not be drawn" for this message only, and takes it back on `bf-react-drawn`.
 */
function reportDrawFailed(err: unknown): void {
    post({ type: 'bf-react-render-failed', message: describeError(err).message });
}

/** The component rendered without a render error (after a mount or new props). */
function reportDrawn(): void {
    post({ type: 'bf-react-drawn' });
}

function errorPanel(err: unknown): React.ReactElement {
    const { message, stack } = describeError(err);
    return React.createElement('div', { className: 'bf-react-error', role: 'alert' },
        React.createElement('strong', null, message),
        stack ? React.createElement('pre', null, stack) : null);
}

/** Outside React: a factory that throws, or a window error after mount (editor mode only). */
function showPanel(err: unknown): void {
    let host = document.getElementById('bf-react-error');
    if (!host) {
        host = document.createElement('div');
        host.id = 'bf-react-error';
        document.body.appendChild(host);
    }
    const { message, stack } = describeError(err);
    host.className = 'bf-react-error';
    host.setAttribute('role', 'alert');
    host.textContent = '';
    const title = document.createElement('strong');
    title.textContent = message;
    host.appendChild(title);
    if (stack) {
        const pre = document.createElement('pre');
        pre.textContent = stack;
        host.appendChild(pre);
    }
}

interface BoundaryProps { mode: Mode; resetKey: number; children?: React.ReactNode }
interface BoundaryState { failed: { error: unknown } | null; resetKey: number }

class Boundary extends React.Component<BoundaryProps, BoundaryState> {
    state: BoundaryState = { failed: null, resetKey: this.props.resetKey };

    static getDerivedStateFromError(error: unknown): Partial<BoundaryState> {
        return { failed: { error } };
    }

    /** New props are a new chance: an error from the old ones is cleared. */
    static getDerivedStateFromProps(props: BoundaryProps, state: BoundaryState): Partial<BoundaryState> | null {
        return props.resetKey !== state.resetKey ? { failed: null, resetKey: props.resetKey } : null;
    }

    componentDidCatch(error: unknown): void {
        reportError(error);
        reportDrawFailed(error);
    }

    componentDidMount(): void {
        if (!this.state.failed) reportDrawn();
    }

    componentDidUpdate(): void {
        if (!this.state.failed) reportDrawn();
    }

    render(): React.ReactNode {
        if (!this.state.failed) return this.props.children;
        return this.props.mode === 'editor' ? errorPanel(this.state.failed.error) : null;
    }
}

function loadComponent(factory: Factory, requireModule: Require): React.ElementType {
    const record: ModuleRecord = { exports: {} };
    factory(record, record.exports, requireModule);
    const exported = record.exports;
    const component = exported && typeof exported === 'object' ? exported.default : exported;
    const isElementType = typeof component === 'function'
        || (component !== null && typeof component === 'object' && '$$typeof' in component);
    if (!isElementType) {
        throw new Error('The component has no default export. Export the component to render: export default function Block(props) { … }');
    }
    return component as React.ElementType;
}

/** Report the document's height whenever it changes; 0 when nothing renders. */
function watchHeight(): () => void {
    let last = -1;
    const measure = () => {
        const body = document.body;
        if (!body) return;
        const height = Math.ceil(Math.max(body.scrollHeight, body.getBoundingClientRect().height));
        if (height === last) return;
        last = height;
        post({ type: 'bf-react-resize', height });
    };
    if (typeof ResizeObserver === 'function') new ResizeObserver(measure).observe(document.body);
    window.addEventListener('load', measure);
    return measure;
}

function listenForErrors(mode: Mode): void {
    window.addEventListener('error', (e: ErrorEvent) => {
        const err = e.error ?? e.message;
        reportError(err);
        if (mode === 'editor') showPanel(err);
    });
    window.addEventListener('unhandledrejection', (e: PromiseRejectionEvent) => {
        reportError(e.reason);
        if (mode === 'editor') showPanel(e.reason);
    });
}

function asProps(value: unknown): Props {
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Props) : {};
}

type AppEmit = (event: string, value?: unknown) => Promise<{ ok: boolean }>;

/** Only the sealed parent sends these rules, produced by frameFonts.ts from local font bytes. */
function frameFonts() {
    let style: HTMLStyleElement | undefined;
    return (css: unknown) => {
        if (typeof css !== 'string' || style?.textContent === css) return;
        if (!css) {
            style?.remove();
            style = undefined;
            return;
        }
        style ??= document.head.appendChild(document.createElement('style'));
        style.textContent = css;
    };
}

/** The app runtime supplies a brokered emit. Site frames and standalone React blocks keep their own emitter. */
export function makeMount(resolve: ResolveModule, appEmit?: AppEmit): Mount {
    return (factory, initialProps, opts) => mount(resolve, factory, initialProps, opts || {}, appEmit);
}

function mount(resolve: ResolveModule, factory: Factory, initialProps: unknown, opts: MountOptions, appEmit?: AppEmit): void {
    const mode: Mode = opts && opts.mode === 'editor' ? 'editor' : 'public';
    const sealed = Boolean(opts && opts.sealed);
    const { emit, settle } = createEmitter(post, reportError);
    const withEmit = (value: unknown): Props => (sealed ? { ...asProps(value), emit: appEmit ?? emit } : asProps(value));
    // Before the component's code runs: what the frame's policy cannot cover (./seal.ts).
    if (sealed) sealWindow(window);
    if (sealed && opts && opts.log === true) forwardConsole();
    listenForErrors(mode);
    const measure = watchHeight();
    const updateFonts = frameFonts();
    let Component: React.ElementType;
    try {
        Component = loadComponent(factory, (name) => resolve(name, emit));
    } catch (err) {
        reportError(err);
        reportDrawFailed(err);
        if (mode === 'editor') showPanel(err);
        measure();
        return;
    }
    const container = document.getElementById('root') || document.body.appendChild(document.createElement('div'));
    const root = ReactDOMClient.createRoot(container, { onUncaughtError: reportError });
    let props = withEmit(initialProps);
    let resetKey = 0;
    // A sealed frame has no data until the parent posts it: render nothing before that.
    let ready = !sealed;
    const render = () => {
        if (!ready) return;
        root.render(React.createElement(Boundary, { mode, resetKey }, React.createElement(Component, props)));
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(measure);
        else setTimeout(measure, 0);
    };
    window.addEventListener('message', (e: MessageEvent) => {
        if (e.source !== window.parent) return;
        const data = e.data as { type?: unknown; css?: unknown; props?: unknown; id?: unknown; ok?: unknown } | null;
        if (!data) return;
        if (sealed && data.type === 'bf-react-fonts') return updateFonts(data.css);
        if (sealed && data.type === 'bf-react-result') {
            settle(data);
            return;
        }
        if (data.type !== 'bf-react-props') return;
        props = withEmit(data.props);
        ready = true;
        resetKey += 1;
        render();
    });
    render();
}

