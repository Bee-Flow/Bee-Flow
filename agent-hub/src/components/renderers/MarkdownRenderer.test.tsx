/**
 * BFSF-259 + BFSF-273 — chat markdown rendering regression guards.
 *
 * 259: Tailwind preflight kills list markers; index.css must restore
 *      list-style on .markdown-content ol/ul (jsdom doesn't apply
 *      stylesheets, so the CSS rules are asserted as strings — same style as
 *      the noPurple tests) while GFM task lists stay marker-less.
 * 273: react-markdown v10 removed the `inline` prop — the PreContext-based
 *      detection must route genuine backtick inline code to the cheap
 *      .inline-code span (no <pre>), keep compact no-language fenced chips
 *      inside a <pre> (the DOM shape the wrapping CSS fix targets), and keep
 *      language-tagged blocks in the full CollapsibleCodeBlock.
 *
 * Run: cd agent-hub && npx vitest run src/components/MarkdownRenderer.test.jsx
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi } from 'vitest';

// Heavy leaf renderers are irrelevant here — mock them out so jsdom doesn't
// pull mermaid/vega.
vi.mock('./MermaidRenderer', () => ({ default: () => <div data-testid="mermaid" /> }));
vi.mock('./VegaLiteRenderer', () => ({ default: () => <div data-testid="vega" /> }));

import MarkdownRenderer from './MarkdownRenderer';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// The app's rules live in app.css, the tokens in index.css (issue 245).
const INDEX_CSS = ['index.css', 'app.css']
    .map((f) => fs.readFileSync(path.resolve(HERE, '../../', f), 'utf8'))
    .join('\n');

describe('BFSF-259 — ordered/unordered lists', () => {
    it('renders a typed numbered list as a real <ol> with its items intact', () => {
        const { container } = render(<MarkdownRenderer content={'intro\n\n1. een\n2. twee\n3. drie'} />);
        const ol = container.querySelector('ol');
        expect(ol).not.toBeNull();
        const items = [...ol!.querySelectorAll('li')].map(li => li.textContent.trim());
        expect(items).toEqual(['een', 'twee', 'drie']);
    });

    it('GFM task lists carry .contains-task-list with a checkbox (no double markers)', () => {
        const { container } = render(<MarkdownRenderer content={'- [ ] taak één\n- [x] taak twee'} />);
        const ul = container.querySelector('.contains-task-list');
        expect(ul).not.toBeNull();
        expect(ul!.querySelectorAll('input[type="checkbox"]').length).toBe(2);
    });

    it('index.css restores list markers and exempts task lists (class-based, ol included)', () => {
        // The renderer relies on author CSS beating Tailwind preflight — pin
        // the exact declarations so a cleanup can't silently drop them.
        expect(INDEX_CSS).toMatch(/\.markdown-content ol \{[^}]*list-style:\s*decimal outside/);
        expect(INDEX_CSS).toMatch(/\.markdown-content ul \{[^}]*list-style:\s*disc outside/);
        expect(INDEX_CSS).toMatch(/\.markdown-content \.contains-task-list \{[^}]*list-style:\s*none/);
    });
});

describe('BFSF-273 — inline vs fenced code routing (PreContext)', () => {
    it('genuine backtick inline code renders as .inline-code with NO <pre> wrapper', () => {
        const { container } = render(<MarkdownRenderer content={'use `beeflow.config.reallyLongToken` here'} />);
        const code = container.querySelector('code.inline-code');
        expect(code).not.toBeNull();
        expect(code!.closest('pre')).toBeNull();
        expect(code!.textContent).toBe('beeflow.config.reallyLongToken');
    });

    it('a short no-language fenced block embedded mid-message stays a compact chip inside <pre>', () => {
        // Must be EMBEDDED — a fence spanning the whole message is unwrapped
        // by stripWrappingCodeBlock before parsing.
        const long = 'x'.repeat(300);
        const { container } = render(<MarkdownRenderer content={`Here is your prompt:\n\n\`\`\`\n${long}\n\`\`\`\n\nCopy it.`} />);
        const chip = container.querySelector('pre code.inline-code');
        expect(chip, 'compact chip keeps the pre>code.inline-code DOM shape the wrap CSS targets').not.toBeNull();
        expect(chip!.textContent).toContain('xxx');
    });

    it('a no-language fence still being written is the full block from its first line', () => {
        // Otherwise it is a chip for two lines and grows a header on the third.
        const { container } = render(<MarkdownRenderer content={'Run this:\n\n```\nnpm install'} isLoading />);
        expect(container.querySelector('.code-surface')).not.toBeNull();
        expect(container.querySelector('pre code.inline-code')).toBeNull();
    });

    it('a closed short no-language fence is a chip, also while the answer streams on', () => {
        const { container } = render(<MarkdownRenderer content={'Run this:\n\n```\nnpm install\n```\n\nThen'} isLoading />);
        expect(container.querySelector('pre code.inline-code')).not.toBeNull();
        expect(container.querySelector('.code-surface')).toBeNull();
    });

    it('language-tagged multi-line blocks still mount the full code block UI', () => {
        const { container } = render(<MarkdownRenderer content={'intro\n\n```js\nconst a = 1;\nconst b = 2;\nconst c = 3;\n```'} />);
        // Full block: no compact chip, real highlighted <pre><code> present.
        expect(container.querySelector('pre code.inline-code')).toBeNull();
        const block = container.querySelector('pre code');
        expect(block).not.toBeNull();
        expect(block!.textContent).toContain('const a = 1;');
    });

    it('index.css declares wrapping on .inline-code (pre-wrap + anywhere)', () => {
        const rule = INDEX_CSS.match(/\.markdown-content \.inline-code \{[^}]*\}/);
        expect(rule).not.toBeNull();
        expect(rule![0]).toContain('white-space: pre-wrap');
        expect(rule![0]).toContain('overflow-wrap: anywhere');
    });
});

describe('MarkdownRenderer inline mode', () => {
    it('keeps bold, italics, code and links, in a span rather than a block', () => {
        const { container } = render(<MarkdownRenderer inline content={'A **bold** and *soft* word, `code` and [a link](https://example.test).'} />);
        expect(container.firstElementChild!.tagName).toBe('SPAN');
        expect(container.querySelector('strong')!.textContent).toBe('bold');
        expect(container.querySelector('em')!.textContent).toBe('soft');
        expect(container.querySelector('code.inline-code')!.textContent).toBe('code');
        const a = container.querySelector('a');
        expect(a!.getAttribute('href')).toBe('https://example.test');
        expect(a!.getAttribute('target')).toBe('_blank');
        expect(container.querySelector('p')).toBeNull();
    });

    it('unwraps blocks to their text: no list, heading, quote, table or fence', () => {
        const md = '# Title\n\n- one\n- two\n\n1. first\n\n> quoted\n\n```js\nconst a = 1;\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |';
        const { container } = render(<MarkdownRenderer inline content={md} />);
        expect(container.querySelector('h1, ul, ol, li, blockquote, pre, table, .table-wrapper')).toBeNull();
        for (const word of ['Title', 'one', 'two', 'first', 'quoted']) expect(container.textContent).toContain(word);
        // The words do not run together: the line breaks between blocks survive for white-space: pre-line.
        expect(container.textContent).toMatch(/one\s+two/);
    });

    it('does not turn dollar amounts into math', () => {
        const { container } = render(<MarkdownRenderer inline content={'It costs $5 and then $6 more.'} />);
        expect(container.querySelector('.katex')).toBeNull();
        expect(container.textContent).toBe('It costs $5 and then $6 more.');
    });

    it('is a div with the block features when not asked for inline', () => {
        const { container } = render(<MarkdownRenderer content={'- one\n- two'} />);
        expect(container.firstElementChild!.tagName).toBe('DIV');
        expect(container.querySelectorAll('li')).toHaveLength(2);
    });
});

// Images in model output do not load from other hosts until the reader asks
// (remoteImages.tsx): a `![x](https://host/...)` in a reply would otherwise be
// a request the browser makes on its own, to a host the model chose.
describe('images from another host', () => {
    it('renders no <img> for an external source until the reader loads it', async () => {
        const user = userEvent.setup();
        const { container } = render(<MarkdownRenderer content="See ![the chart](https://example.com/a.png?q=secret)" />);
        expect(container.querySelector('img')).toBeNull();
        const placeholder = screen.getByTestId('remote-image-deferred');
        expect(placeholder.textContent).toContain('the chart');
        expect(placeholder.textContent).toContain('example.com');
        expect(placeholder.textContent).not.toContain('secret');

        await user.click(screen.getByRole('button', { name: 'Load image' }));
        const img = container.querySelector('img');
        expect(img).not.toBeNull();
        expect(img!.getAttribute('src')).toBe('https://example.com/a.png?q=secret');
        expect(img!.getAttribute('alt')).toBe('the chart');
    });

    it('renders same-origin images straight away, a protocol-relative one not', () => {
        const { container } = render(
            <MarkdownRenderer content={`![a](/api/files/1)\n\n![b](${window.location.origin}/uploads/b.png)\n\n![c](//example.com/c.png)`} />,
        );
        const sources = [...container.querySelectorAll('img')].map((img) => img.getAttribute('src'));
        expect(sources).toEqual(['/api/files/1', `${window.location.origin}/uploads/b.png`]);
        expect(screen.getAllByTestId('remote-image-deferred')).toHaveLength(1);
    });

    it('keeps rendering an image whose scheme react-markdown dropped (data:) as before', () => {
        // react-markdown's url transform leaves such an image without a source;
        // nothing is fetched, so the guard does not step in.
        const { container } = render(<MarkdownRenderer content="![b](data:image/png;base64,iVBORw0KGgo=)" />);
        expect(container.querySelector('img')).not.toBeNull();
        expect(screen.queryByTestId('remote-image-deferred')).toBeNull();
    });

    it('renders external images straight away where a view opts out (the reader\'s own text)', () => {
        const { container } = render(<MarkdownRenderer content="![x](https://example.com/a.png)" allowRemoteImages />);
        expect(container.querySelector('img')?.getAttribute('src')).toBe('https://example.com/a.png');
    });
});

// The components map handed to react-markdown is its element types: a map
// rebuilt on every render gives React a new type for every code block, which
// unmounts and remounts it on each streamed update (colour, fold and the
// reader's "Show all" all reset).
describe('streaming keeps the rendered blocks mounted', () => {
    const lines = (n: number) => Array.from({ length: n }, (_, i) => `const v${i} = ${i};`).join('\n');
    const answer = (n: number) => `Here it is:\n\n\`\`\`ts\n${lines(n)}\n`;

    it('reuses the same code block node when more lines stream in', async () => {
        vi.useFakeTimers();
        try {
            const { container, rerender } = render(<MarkdownRenderer content={answer(30)} isLoading />);
            const before = container.querySelector('.code-surface');
            expect(before).not.toBeNull();
            rerender(<MarkdownRenderer content={answer(35)} isLoading />);
            // Only the markdown throttle (150 ms) stands between a chunk and the
            // screen: the new lines show, coloured, with no highlight delay.
            await act(() => vi.advanceTimersByTimeAsync(200));
            expect(container.querySelector('pre')!.textContent).toContain('const v34 = 34;');
            expect(container.querySelector('pre .hljs-keyword')).not.toBeNull();
            expect(container.querySelector('.code-surface')).toBe(before);
        } finally {
            vi.useRealTimers();
        }
    });

    it('a block whose fence is closed counts as complete while the answer streams on', () => {
        const { container } = render(<MarkdownRenderer content={`${answer(30)}\`\`\`\n\nAnd then`} isLoading />);
        expect((container.querySelector('.code-surface') as HTMLElement).dataset.fold).toBe('folded');
        const open = render(<MarkdownRenderer content={answer(30)} isLoading />);
        expect((open.container.querySelector('.code-surface') as HTMLElement).dataset.fold).toBe('streaming-tail');
    });

    it('reuses heading and table nodes across updates', async () => {
        vi.useFakeTimers();
        try {
            const md = '# Title\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nmore';
            const { container, rerender } = render(<MarkdownRenderer content={md} isLoading />);
            const h1 = container.querySelector('h1');
            const table = container.querySelector('.table-wrapper');
            rerender(<MarkdownRenderer content={`${md} text`} isLoading />);
            await act(() => vi.advanceTimersByTimeAsync(200));
            expect(container.textContent).toContain('more text');
            expect(container.querySelector('h1')).toBe(h1);
            expect(container.querySelector('.table-wrapper')).toBe(table);
        } finally {
            vi.useRealTimers();
        }
    });
});

describe('links outside a chat answer', () => {
    it('stay ordinary links that open in a new tab, also when written as a citation in parentheses', () => {
        const { container } = render(<MarkdownRenderer content={'The law starts in July ([Rijksoverheid](https://www.rijksoverheid.nl/wet)).'} />);
        const link = screen.getByRole('link', { name: 'Rijksoverheid' });
        expect(link).toHaveAttribute('href', 'https://www.rijksoverheid.nl/wet');
        expect(link).toHaveAttribute('target', '_blank');
        expect(link).toHaveAttribute('rel', 'noopener noreferrer');
        expect(container.querySelector('[data-source-chip]')).toBeNull();
    });
});
