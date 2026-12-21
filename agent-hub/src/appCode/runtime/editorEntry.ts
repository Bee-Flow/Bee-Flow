/**
 * Editor only. The production frame never imports the development renderer.
 * The parent sends a complete, checked module. It cannot provide module loaders,
 * and no untrusted script executes in the parent document.
 */
import './refreshPrelude';
import './entry';
import { Component, createElement, useLayoutEffect, useSyncExternalStore, type ElementType, type ReactNode } from 'react';
import { draftGuard } from './refreshGuard';
import { performReactRefresh, register, setSignature } from 'react-refresh/runtime';
import type { Mount } from '@/marketing/reactBlock/runtime/mountCore';

type Factory = Parameters<Mount>[0];
type Families = Map<string, { type: unknown; signature: string }>;
type Revision = { component: ElementType; families: Families; factory: Factory };

declare global {
    interface Window {
        __bfComponentFamily?: (type: unknown, id: string, signature: string) => void;
        __bfReceiveModule?: (factory: Factory) => void;
    }
}

function receiveFactory(compiled: string): Factory {
    let candidate: Factory | undefined;
    window.__bfReceiveModule = factory => { candidate = factory; };
    const script = document.createElement('script');
    try {
        script.textContent = 'window.__bfReceiveModule(function(module,exports,require){\n' + compiled + '\n});';
        document.head.appendChild(script);
    } finally {
        script.remove();
        delete window.__bfReceiveModule;
    }
    if (!candidate) throw new Error('The updated component could not be loaded.');
    return candidate;
}

function readRevision(factory: Factory, resolve: Parameters<Factory>[2]): Revision {
    const record = { exports: {} as Record<string, unknown> };
    const families: Families = new Map();
    window.__bfComponentFamily = (type, id, signature) => {
        if (typeof type === 'function' || (type && typeof type === 'object' && '$$typeof' in type)) {
            families.set(id, { type, signature });
        }
    };
    try {
        factory(record, record.exports, resolve);
    } finally {
        delete window.__bfComponentFamily;
    }
    const component = record.exports.default;
    if (typeof component !== 'function' && !(component && typeof component === 'object' && '$$typeof' in component)) {
        throw new Error('Missing component.');
    }
    if (!Array.from(families.values()).some(f => f.type === component)) {
        families.set('entry', { type: component, signature: 'default' });
    }
    return { component: component as ElementType, families, factory };
}

function registerRevision(rev: Revision) {
    for (const [id, family] of rev.families) {
        setSignature(family.type, family.signature);
        register(family.type, id);
    }
}

function compatible(previous: Revision, candidate: Revision) {
    for (const [id, entry] of previous.families) {
        if (candidate.families.get(id)?.signature !== entry.signature) return false;
    }
    return true;
}

function notice(state: 'pending' | 'applied' | 'failed', attempt?: number) {
    // nosemgrep: javascript.browser.security.wildcard-postmessage-configuration.wildcard-postmessage-configuration -- sealed parent, only a status, never form data
    window.parent.postMessage({ type: 'bf-react-event', event: 'studio.refresh', value: { state, attempt } }, '*');
}

type Inputs = Record<string, unknown>;
type Draw = { revision: Revision; inputs: Inputs };
type BoundaryProps = { revision: Revision; recover: () => boolean; children?: ReactNode };
type BoundaryState = { revision: Revision; failed: boolean };

class UpdateBoundary extends Component<BoundaryProps, BoundaryState> {
    state = { revision: this.props.revision, failed: false };
    static getDerivedStateFromError() { return { failed: true }; }
    static getDerivedStateFromProps(props: BoundaryProps, state: BoundaryState) {
        return props.revision === state.revision ? null : { revision: props.revision, failed: false };
    }
    componentDidCatch(error: unknown) {
        // Initial render errors still go to the normal frame boundary.
        if (!this.props.recover()) throw error;
    }
    render() { return this.state.failed ? null : this.props.children; }
}

/** Keep one confirmed draw. A module which parses but throws on render must
 * never replace that checkpoint. Recreate its families so Refresh does not
 * redirect a recovered component back to a broken implementation. */
function revisionStore(initial: Revision, resolve: Parameters<Factory>[2]) {
    const listeners = new Set<() => void>();
    const guard = draftGuard();
    let revision = initial;
    let good: Draw | undefined;
    let rollback: Draw | undefined;
    let trying = false;
    let attempt: number | undefined;
    const replace = (next: Revision) => {
        revision = next;
        registerRevision(next);
        performReactRefresh();
        for (const listener of listeners) listener();
    };
    const pause = (state: 'pending' | 'failed') => {
        guard.pause();
        notice(state, attempt);
    };
    const recover = () => {
        const previous = good;
        if (!previous || !trying) return false;
        trying = false;
        pause('failed');
        const failed = revision;
        queueMicrotask(() => {
            if (revision !== failed) return;
            try {
                rollback = { revision: readRevision(previous.revision.factory, resolve), inputs: previous.inputs };
                replace(rollback.revision);
            } catch { pause('failed'); }
        });
        return true;
    };
    const update = (compiled: string, force: boolean, nextAttempt?: number) => {
        // The load handler replays a message that may already have arrived.
        if (attempt !== undefined && nextAttempt !== undefined && nextAttempt <= attempt) return;
        attempt = nextAttempt;
        trying = false;
        try {
            const next = readRevision(receiveFactory(compiled), resolve);
            if (!force && guard.wouldLoseInput(compiled, compatible(revision, next))) return pause('pending');
            guard.resume();
            rollback = undefined;
            trying = true;
            replace(next);
            // Before the first draw the host is still holding the first props.
            if (!good && trying) {
                trying = false;
                notice('applied', attempt);
            }
        } catch {
            if (!recover()) pause('failed');
        }
    };
    const drawn = (draw: Draw) => {
        if (revision !== draw.revision) return;
        good = draw;
        if (trying) notice('applied', attempt);
        trying = false;
    };
    return {
        update, recover, drawn,
        subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; },
        current: () => revision,
        props: (inputs: Inputs) => rollback?.inputs ?? inputs,
    };
}

function listenForUpdates(initial: Revision, resolve: Parameters<Factory>[2]) {
    const store = revisionStore(initial, resolve);
    window.addEventListener('message', (e: MessageEvent) => {
        if (e.source !== window.parent || e.data?.type !== 'bf-project-update' || typeof e.data.compiled !== 'string') return;
        store.update(e.data.compiled, e.data.force === true, e.data.attempt);
    });
    function Paint({ revision, inputs }: Draw) {
        useLayoutEffect(() => store.drawn({ revision, inputs }), [revision, inputs]);
        return createElement(revision.component, inputs);
    }
    return function LiveProject(props: Inputs) {
        const revision = useSyncExternalStore(store.subscribe, store.current);
        return createElement(UpdateBoundary, { revision, recover: store.recover },
            createElement(Paint, { revision, inputs: store.props(props) }));
    };
}

const mount = window.__bfReactMount!;
window.__bfReactMount = (factory, props, opts) => mount((record, _exports, resolve) => {
    const initial = readRevision(factory, resolve);
    const live = listenForUpdates(initial, resolve);
    registerRevision(initial);
    record.exports = { default: live };
}, props, opts);
