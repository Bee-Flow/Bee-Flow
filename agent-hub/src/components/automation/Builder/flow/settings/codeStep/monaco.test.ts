import { describe, it, expect, vi } from 'vitest';
import { codeModelOf, configureTsx, monacoVsUrl } from './monaco';
import { buildMarkersOf, textareaOffsetTop } from './codeMarkers';

/** The editor runtime comes from this app, at <base>monaco/vs: never the CDN. */
describe('monacoVsUrl', () => {
    it('is the app\'s own origin at the root', () => {
        expect(monacoVsUrl('/', 'https://beeflow.example')).toBe('https://beeflow.example/monaco/vs');
    });

    it('follows a sub-path base (the Nextcloud embed build)', () => {
        expect(monacoVsUrl('/index.php/apps/app_api/proxy/beeflow/', 'https://cloud.example'))
            .toBe('https://cloud.example/index.php/apps/app_api/proxy/beeflow/monaco/vs');
    });

    it('tolerates a base without a trailing slash', () => {
        expect(monacoVsUrl('/app', 'https://x.example')).toBe('https://x.example/app/monaco/vs');
    });

    it('never points at a CDN', () => {
        expect(monacoVsUrl()).not.toMatch(/jsdelivr|cdn/);
    });
});

/** A file of an app's code is TypeScript with JSX, checked by the build; an automation's code stays JavaScript. */
describe('the editor model of a code file', () => {
    it('a .ts or .tsx file is TypeScript, on a URI whose extension allows JSX; anything else JavaScript', () => {
        expect(codeModelOf('components/OrderTable/index.tsx')).toEqual({ language: 'typescript', path: 'file:///app-code/components/OrderTable/index.tsx' });
        expect(codeModelOf('lib/sum.ts')).toEqual({ language: 'typescript', path: 'file:///app-code/lib/sum.ts' });
        expect(codeModelOf(undefined)).toEqual({ language: 'javascript' });
        expect(codeModelOf('notes.md')).toEqual({ language: 'javascript' });
    });

    it('TSX turns JSX on and the editor\'s own semantic marks off (it lacks the app\'s types); syntax marks stay; all is put back after', () => {
        const compiler: Record<string, unknown>[] = [];
        const diagnostics: Record<string, unknown>[] = [];
        const defaults = {
            getCompilerOptions: () => ({ strict: true }),
            setCompilerOptions: (o: Record<string, unknown>) => { compiler.push(o); },
            getDiagnosticsOptions: () => ({ noSemanticValidation: false }),
            setDiagnosticsOptions: (o: Record<string, unknown>) => { diagnostics.push(o); },
        };
        const restore = configureTsx({ typescript: { typescriptDefaults: defaults, JsxEmit: { ReactJSX: 4 }, ScriptTarget: { ES2020: 7 }, ModuleKind: { ESNext: 99 } } });
        expect(compiler[0]).toMatchObject({ strict: true, jsx: 4, target: 7, module: 99 });
        expect(diagnostics[0]).toEqual({ noSemanticValidation: true, noSyntaxValidation: false });
        restore?.();
        expect(compiler[1]).toEqual({ strict: true });
        expect(diagnostics[1]).toEqual({ noSemanticValidation: false });
        expect(configureTsx(null)).toBeNull();
    });

    it('the build\'s problems of a file are the editor\'s error marks', () => {
        expect(buildMarkersOf([{ line: 3, col: 5, message: 'Bad.' }])).toEqual([{ startLineNumber: 3, startColumn: 5, endLineNumber: 3, endColumn: 205, message: 'Bad.', severity: 8, source: 'Bee Flow' }]);
    });
});

describe('textareaOffsetTop', () => {
    it('measures on a copy that wraps at the box\'s inner width, with the text before the offset', () => {
        const ta = document.createElement('textarea');
        ta.value = 'a long first line\nsecond';
        document.body.appendChild(ta);
        Object.defineProperty(ta, 'clientWidth', { configurable: true, value: 240 });
        let seen: { width: string; whiteSpace: string; text: string } | null = null;
        const top = vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
            const mirror = this.parentElement as HTMLElement;
            seen = { width: mirror.style.width, whiteSpace: mirror.style.whiteSpace, text: mirror.firstChild?.textContent ?? '' };
            return 54;
        });
        expect(textareaOffsetTop(ta, 18)).toBe(54);
        top.mockRestore();
        expect(seen).toEqual({ width: '240px', whiteSpace: 'pre-wrap', text: 'a long first line\n' });
        expect(document.body.children).toHaveLength(1);
        ta.remove();
    });
});
