// Existing installed modules resolve their JSX, hooks and portal imports via
// public/module-shims and the import map. Bundle their published ABI separately.
// Only opening an installed module loads this code, before its first import.
import * as React from 'react';
import * as ReactDOM from 'react-dom';
import * as ReactDOMClient from 'react-dom/client';
import * as JsxRuntime from 'react/jsx-runtime';

declare global {
    interface Window {
        __BEEFLOW_SHARED__?: typeof shared;
    }
}

const shared = {
    react: React,
    'react-dom': ReactDOM,
    'react-dom/client': ReactDOMClient,
    'react/jsx-runtime': JsxRuntime,
};

if (typeof window !== 'undefined') {
    // Assigned unconditionally: the browser caches the module runtime by URL.
    window.__BEEFLOW_SHARED__ = shared;
}

