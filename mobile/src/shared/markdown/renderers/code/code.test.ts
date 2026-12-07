/**
 * The code block's languages, colours and highlighting, held to the web:
 * the grammars MarkdownRenderer.jsx registers (under the same names), its
 * header labels, its panel colours, and highlight.js's GitHub Dark theme read
 * from the stylesheet the web imports.
 */

import { act, renderHook } from '@testing-library/react-native';
import hljs from 'highlight.js/lib/core';
import fs from 'node:fs';
import path from 'node:path';

import { webSourceText } from '@/shared/testing/webModule';

import { lastLinesStart, runsFrom } from './CodeBlock';
import { CODE_PANEL, GITHUB_DARK, paintedScope } from './codeTheme';
import { htmlToRuns, scopeKey } from './hljsHtml';
import { GRAMMAR_OF, isCompactSnippet, languageLabel } from './languages';
import { highlightDelay, highlightRuns, useHighlight } from './useHighlight';

const WEB = ['MarkdownRenderer.tsx', 'CollapsibleCodeBlock.tsx', 'codeHighlight.ts'].map((f) => webSourceText(`components/renderers/${f}`)).join('\n');
const MOBILE = path.resolve(__dirname, '../../../../..');
const WEB_CSS = fs.readFileSync(path.join(MOBILE, '../agent-hub/src/app.css'), 'utf8');
const GITHUB_DARK_CSS = fs.readFileSync(path.join(MOBILE, 'node_modules/highlight.js/styles/github-dark.css'), 'utf8');

/** The aliases a highlight.js grammar declares itself (`python` → py, gyp, ipython). */
function declaredAliases(grammar: string): string[] {
    highlightRuns('x', grammar); // loads the engine, which registers the grammars
    return hljs.getLanguage(grammar)?.aliases ?? [];
}

describe('lockstep with the web', () => {
    it('registers the web’s grammars, each once, and knows every name the web knows', () => {
        const imports = new Map([...WEB.matchAll(/^import (\w+) from 'highlight\.js\/lib\/languages\/(\w+)';$/gm)].map((m) => [m[1], m[2]]));
        const registered = [...WEB.matchAll(/hljs\.registerLanguage\('([\w-]+)', (\w+)\)/g)].map((m) => [m[1], imports.get(m[2] as string)]);
        // The web registers each grammar once, under its own name.
        expect(registered.every(([name, grammar]) => name === grammar)).toBe(true);
        const grammars = registered.map(([name]) => name as string);
        expect([...new Set(Object.values(GRAMMAR_OF))].sort()).toEqual([...grammars].sort());
        // The aliases the web adds on top of the grammars' own.
        const added = new Map(
            [...WEB.matchAll(/hljs\.registerAliases\(\[([^\]]*)\], \{ languageName: '(\w+)' \}\)/g)]
                .flatMap((m) => [...(m[1] as string).matchAll(/'([\w-]+)'/g)].map((a) => [a[1] as string, m[2] as string])),
        );
        expect(added.size).toBeGreaterThan(0);
        for (const [alias, grammar] of added) expect({ alias, grammar: GRAMMAR_OF[alias] }).toEqual({ alias, grammar });
        // Every name here is one the web resolves to the same grammar.
        for (const [name, grammar] of Object.entries(GRAMMAR_OF)) {
            const known = name === grammar || declaredAliases(grammar).includes(name) || added.get(name) === grammar;
            expect({ name, grammar, known }).toEqual({ name, grammar, known: true });
        }
    });

    it('paints the web’s panel', () => {
        // The web's code block draws its panel with the .code-surface rules in app.css.
        const rule = (selector: string) => {
            const at = WEB_CSS.indexOf(`\n${selector} {`);
            expect(at).toBeGreaterThanOrEqual(0);
            return WEB_CSS.slice(at, WEB_CSS.indexOf('}', at));
        };
        const surface = rule('.code-surface');
        expect(surface).toContain(`background: ${CODE_PANEL.background};`);
        expect(surface).toContain(`border: 1px solid ${CODE_PANEL.border};`);
        const head = rule('.code-surface-head');
        expect(head).toContain(`border-bottom: 1px solid ${CODE_PANEL.headerBorder};`);
        expect(head).toContain(`color: ${CODE_PANEL.headerText};`);
        expect(head).not.toContain('background');
        expect(CODE_PANEL.headerBackground).toBe('transparent');
        expect(WEB_CSS).toContain(`.code-surface-copy[data-copied] { color: ${CODE_PANEL.copied}; }`);
        expect(WEB).toContain('className="code-surface"');
        expect(WEB).toContain("import 'highlight.js/styles/github-dark.min.css';");
    });

    it('colours every scope as github-dark.css does', () => {
        const rules = [...GITHUB_DARK_CSS.matchAll(/([^{}]+)\{([^}]*)\}/g)];
        let checked = 0;
        for (const [, selectors, body] of rules) {
            const color = /(?:^|[\s;])color:\s*(#[0-9a-f]{6})/i.exec(body as string)?.[1];
            if (!color) continue;
            for (const raw of (selectors as string).split(',').map((s) => s.trim())) {
                const simple = /^\.hljs-([\w-]+)((?:\.[\w-]+)*)$/.exec(raw);
                if (!simple) continue;
                const key = `${simple[1]}${simple[2]}`;
                expect({ key, color: GITHUB_DARK[key]?.color }).toEqual({ key, color });
                checked += 1;
            }
        }
        expect(checked).toBe(Object.keys(GITHUB_DARK).length);
        expect(GITHUB_DARK_CSS).toContain(`color: ${CODE_PANEL.text}`);
    });
});

describe('languages', () => {
    it('names a language as the header shows it', () => {
        expect(languageLabel('ts')).toBe('TypeScript');
        expect(languageLabel('Dockerfile')).toBe('Dockerfile');
        expect(languageLabel('elixir')).toBe('Elixir');
        expect(languageLabel('')).toBe('');
    });

    it('treats one or two unlabelled lines as the compact chip', () => {
        expect(isCompactSnippet('npm i', '')).toBe(true);
        expect(isCompactSnippet('a\nb', '')).toBe(true);
        expect(isCompactSnippet('a\nb\nc', '')).toBe(false);
        expect(isCompactSnippet('x', 'js')).toBe(false);
    });
});

describe('highlighting', () => {
    it('reads hljs’s HTML into runs, inner spans winning and entities decoded', () => {
        const runs = htmlToRuns('<span class="hljs-string">&quot;a<span class="hljs-subst">${b}</span>&quot;</span> &amp;&amp; x', paintedScope);
        expect(runs).toEqual([
            { text: '"a', scope: 'string' },
            { text: '${b}', scope: 'subst' },
            { text: '"', scope: 'string' },
            { text: ' && x', scope: null },
        ]);
    });

    it('keys compound scopes and falls back to their base', () => {
        expect(scopeKey('hljs-title function_')).toBe('title.function_');
        expect(paintedScope('title.function_')).toBe('title.function_');
        expect(paintedScope('title.unknown_')).toBe('title');
        expect(paintedScope('params')).toBeNull();
    });

    it('highlights the web’s languages, and auto-detects an unlabelled block', () => {
        const ts = highlightRuns('const x: number = 1;', 'ts') ?? [];
        expect(ts).toContainEqual({ text: 'const', scope: 'keyword' });
        const py = highlightRuns('def greet(name):\n    return f"hi {name}"', 'python') ?? [];
        expect(py).toContainEqual({ text: 'def', scope: 'keyword' });
        expect(highlightRuns('SELECT id, name FROM users WHERE active = 1 ORDER BY name;', '')).toContainEqual({ text: 'SELECT', scope: 'keyword' });
        expect(highlightRuns('x', 'no-such-language')).not.toBeNull();
    });

    it('registers each grammar once and reaches the rest by alias, tsx included', () => {
        expect(highlightRuns('const x = <A />;', 'tsx')).toContainEqual({ text: 'const', scope: 'keyword' });
        expect(highlightRuns('echo hi', 'shell')).not.toBeNull();
        const names = hljs.listLanguages();
        expect(names).toHaveLength(new Set(Object.values(GRAMMAR_OF)).size);
        expect(names).not.toContain('py');
    });

    it('keeps the colours of the code already highlighted while more streams in', async () => {
        jest.useFakeTimers();
        try {
            const first = 'const a = 1;';
            const { result, rerender } = await renderHook(({ code }: { code: string }) => useHighlight(code, 'ts'), { initialProps: { code: first } });
            await act(async () => {
                jest.advanceTimersByTime(200);
            });
            expect(result.current).toContainEqual({ text: 'const', scope: 'keyword' });
            await rerender({ code: `${first}\nconst b` });
            // No timer has run: the old runs stay, the new text follows plain.
            expect(result.current).toContainEqual({ text: 'const', scope: 'keyword' });
            expect(result.current?.map((r) => r.text).join('')).toBe(`${first}\nconst b`);
            expect(result.current?.[result.current.length - 1]).toEqual({ text: '\nconst b', scope: null });
        } finally {
            jest.useRealTimers();
        }
    });

    it('cuts the runs where the streaming window starts', () => {
        const code = 'a\nb\nc\nd';
        expect(lastLinesStart(code, 2)).toBe(4);
        expect(lastLinesStart(code, 9)).toBe(0);
        const runs = [{ text: 'a\nb', scope: 'keyword' }, { text: '\nc\nd', scope: null }];
        expect(runsFrom(runs, 2)).toEqual([{ text: 'b', scope: 'keyword' }, { text: '\nc\nd', scope: null }]);
        expect(runsFrom(runs, 4)).toEqual([{ text: 'c\nd', scope: null }]);
    });

    it('waits longer before highlighting a long block', () => {
        expect(highlightDelay('x')).toBe(150);
        expect(highlightDelay('x'.repeat(1001))).toBe(300);
    });
});
