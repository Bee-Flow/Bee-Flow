// Monaco, loaded lazily and measured against the app's theme. Moved here from
// codeFields.jsx unchanged in behaviour; see CodeEditorField for the three
// ways it can fail and what the author gets instead.
import { useEffect, type ComponentType } from 'react';
import { lazy } from '@/utils/lazyWithReload';
import { logger } from '@/utils/logger';

/** What we hand Monaco; the real component takes more, we pass only these. */
export interface MonacoProps {
    height: string;
    language: string;
    value: string;
    onChange: (v: string | undefined) => void;
    onMount: (editor: unknown, monaco: unknown) => void;
    onUnavailable: () => void;
    theme: string;
    options: Record<string, unknown>;
    /** The model's file name: its extension tells the TypeScript worker the language (`.tsx` = JSX). */
    path?: string;
    /** Runs before the editor is created, with the Monaco namespace. */
    beforeMount?: (monaco: unknown) => void;
}

/** The stand-in the failed import resolves to: it reports, and renders nothing. */
function MonacoUnavailable({ onUnavailable }: { onUnavailable?: () => void }) {
    useEffect(() => { onUnavailable?.(); }, [onUnavailable]);
    return null;
}

/**
 * Monaco, lazily. The catch lives INSIDE the importer, so lazyWithReload
 * never sees the rejection and never reloads the page: a missing syntax
 * highlighter is not worth throwing the builder (and its unsaved autosave
 * debounce) away for, when a working textarea is one state flag below. The
 * failure resolves to a real component (not null, which is an invalid element
 * type) so the render that reveals it succeeds and reports itself.
 */
/**
 * Where the editor runtime comes from: this app, never the CDN default of
 * @monaco-editor/react (cdn.jsdelivr.net). vite.config.js (monacoSelfHost)
 * puts `monaco-editor/min/vs` at `<base>monaco/vs`, so an offline self-host
 * gets the editor and no author's IP address reaches a third party. An
 * absolute URL, because the AMD loader resolves `vs` against its own script.
 */
export function monacoVsUrl(base: string = import.meta.env.BASE_URL || '/', origin: string = window.location.origin): string {
    return new URL(`${base.endsWith('/') ? base : `${base}/`}monaco/vs`, origin).href;
}

type MonacoModule = { default?: unknown; loader?: { config: (c: { paths: { vs: string } }) => void } };

export const MonacoEditor = lazy(() => import('@monaco-editor/react')
    .then((m: MonacoModule) => {
        if (!m.default) throw new Error('Monaco default export missing');
        m.loader?.config({ paths: { vs: monacoVsUrl() } });
        return { default: m.default as ComponentType<{ onUnavailable?: () => void }> };
    })
    .catch((err: unknown) => {
        console.error('[codeStep] Monaco failed to load:', err);
        return { default: MonacoUnavailable };
    })) as unknown as ComponentType<MonacoProps>;

type TsDefaults = {
    getCompilerOptions?: () => Record<string, unknown>;
    setCompilerOptions?: (o: Record<string, unknown>) => void;
    getDiagnosticsOptions?: () => Record<string, unknown>;
    setDiagnosticsOptions?: (o: Record<string, unknown>) => void;
};
type TsNamespace = {
    typescriptDefaults?: TsDefaults;
    JsxEmit?: { ReactJSX?: number };
    ScriptTarget?: { ES2020?: number };
    ModuleKind?: { ESNext?: number };
};
/** The part of the Monaco namespace the TSX set-up reads. */
export type MonacoTsNs = { typescript?: TsNamespace; languages?: { typescript?: TsNamespace } };

/** The TypeScript namespace: top level since Monaco 0.55, under `languages` before. */
function tsOf(monaco: MonacoTsNs | null): TsNamespace | null {
    const ns = monaco?.typescript?.typescriptDefaults ? monaco.typescript : monaco?.languages?.typescript;
    return ns && ns.typescriptDefaults ? ns : null;
}

/**
 * TSX without false alarms: JSX on, and no semantic checks. The editor has neither the app's typed
 * contract nor React's types, so its own type checker would mark correct code (every import, every
 * prop) as wrong; whoever owns the real check (the build, the compiler of a website block) sends its
 * problems as markers instead. Syntax errors stay. The settings are global to Monaco, so the previous
 * ones come back with the function this returns (null when this Monaco has no TypeScript).
 */
export function configureTsx(monaco: MonacoTsNs | null): (() => void) | null {
    const ts = tsOf(monaco);
    const defaults = ts?.typescriptDefaults;
    if (!ts || !defaults?.setCompilerOptions || !defaults.setDiagnosticsOptions) return null;
    const prevCompiler = defaults.getCompilerOptions?.() || {};
    const prevDiagnostics = defaults.getDiagnosticsOptions?.() || {};
    defaults.setCompilerOptions({
        ...prevCompiler,
        jsx: ts.JsxEmit?.ReactJSX,
        target: ts.ScriptTarget?.ES2020,
        module: ts.ModuleKind?.ESNext,
        allowNonTsExtensions: true,
        allowJs: true,
        esModuleInterop: true,
    });
    defaults.setDiagnosticsOptions({ ...prevDiagnostics, noSemanticValidation: true, noSyntaxValidation: false });
    return () => {
        defaults.setCompilerOptions?.(prevCompiler);
        defaults.setDiagnosticsOptions?.(prevDiagnostics);
    };
}

/**
 * The editor model of a file of an app's code: TypeScript for .ts and .tsx (the extension of the
 * model's URI tells the worker when JSX is allowed), JavaScript for anything else (an automation's
 * code step, which has no file).
 */
export function codeModelOf(path: string | null | undefined): { language: 'typescript' | 'javascript'; path?: string } {
    if (!path || !(path.endsWith('.ts') || path.endsWith('.tsx'))) return { language: 'javascript' };
    return { language: 'typescript', path: `file:///app-code/${path}` };
}

/** Which editor the user picked last, remembered per user. */
export const EDITOR_PREF_KEY = 'automation.codeStep.editor';

/**
 * How long we wait for Monaco to actually appear before handing the author a
 * textarea anyway. `@monaco-editor/react` resolves as soon as its wrapper
 * chunk arrives; the editor RUNTIME is fetched afterwards from this app
 * (monacoVsUrl). When that fetch never completes (a proxy that drops it, a
 * build without the copied files) the import succeeds and onMount never fires,
 * so only a deadline notices. Generous on purpose: nothing is lost when it
 * fires late because the code lives in the draft.
 */
export const MONACO_MOUNT_DEADLINE_MS = 8000;

/**
 * Is the card surface dark? Measured from --bg-card rather than listed by
 * theme name, so a theme added next year needs no entry here. Null when there
 * is nothing to measure (jsdom, a token that resolves to empty).
 */
function surfaceIsDark(): boolean | null {
    if (typeof document === 'undefined' || typeof window === 'undefined') return null;
    let raw = '';
    try {
        raw = window.getComputedStyle(document.documentElement).getPropertyValue('--bg-card').trim();
    } catch {
        return null;
    }
    if (!raw) return null;
    let rgb: number[] | null = null;
    const hex = raw.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (hex) {
        const h = hex[1].length === 3 ? hex[1].split('').map(c => c + c).join('') : hex[1];
        rgb = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
    } else {
        const fn = raw.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i);
        if (fn) rgb = [Number(fn[1]), Number(fn[2]), Number(fn[3])];
    }
    if (!rgb || rgb.some(n => !Number.isFinite(n))) return null;
    // Rec. 601 luma: we choose between two editor themes, not check contrast.
    const luma = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
    return luma < 0.5;
}

export function monacoTheme(): string {
    const dark = surfaceIsDark();
    if (dark !== null) return dark ? 'vs-dark' : 'vs';
    // Nothing measurable. The app's default theme is dark, and the OS
    // preference is the better of the two remaining guesses.
    try {
        if (window.matchMedia?.('(prefers-color-scheme: dark)').matches) return 'vs-dark';
    } catch (err) { logger.debug('jsdom without matchMedia', err); }
    return 'vs';
}

export function monacoOptions(ariaLabel: string): Record<string, unknown> {
    return {
        // Monaco's own accessible name: the visible label has no control to
        // point at, because which control exists depends on the user's choice.
        ariaLabel,
        accessibilitySupport: 'auto',
        minimap: { enabled: false },
        fontSize: 12,
        lineNumbers: 'on',
        wordWrap: 'on',
        scrollBeyondLastLine: false,
        automaticLayout: true,
        tabSize: 2,
        insertSpaces: true,
        renderWhitespace: 'selection',
        folding: true,
        glyphMargin: true,
        // Suggestions are help, not a takeover: a popup that steals Enter is
        // the thing that makes people go back to a textarea.
        quickSuggestions: { other: false, comments: false, strings: false },
    };
}
