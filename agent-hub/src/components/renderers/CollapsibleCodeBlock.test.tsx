import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect } from 'vitest';
import { CollapsibleCodeBlock } from './CollapsibleCodeBlock';
import { StreamingContext } from './CodeRenderer';

const code = (n: number) => Array.from({ length: n }, (_, i) => `const v${i} = ${i};`).join('\n') + '\n';

function Block({ lines, live = false, language = 'ts' }: { lines: number; live?: boolean; language?: string }) {
    return (
        <StreamingContext.Provider value={live}>
            <pre>
                <CollapsibleCodeBlock className={language ? `language-${language}` : undefined}>{code(lines)}</CollapsibleCodeBlock>
            </pre>
        </StreamingContext.Provider>
    );
}

const surface = (container: HTMLElement) => container.querySelector('.code-surface') as HTMLElement;
const pre = (container: HTMLElement) => container.querySelector('pre.code-surface-pre') as HTMLElement;

describe('CollapsibleCodeBlock fold', () => {
    it('shows a 25-line block whole, without a button', () => {
        const { container } = render(<Block lines={25} />);
        expect(surface(container).dataset.fold).toBe('growing');
        expect(screen.queryByRole('button', { name: /Show all/ })).toBeNull();
    });

    it('folds a 26-line block in its first paint, by line count, with the height in CSS', () => {
        const { container } = render(<Block lines={26} />);
        expect(surface(container).dataset.fold).toBe('folded');
        expect(pre(container).style.maxHeight).toBe('');
        expect(container.querySelector('.code-surface-fade')).not.toBeNull();
        expect(container.querySelector('.code-surface-head')!.textContent).toContain('TypeScript · 26 lines');
    });

    it('names the hidden length on the button and reports its state', async () => {
        const user = userEvent.setup();
        const { container } = render(<Block lines={40} />);
        const button = screen.getByRole('button', { name: 'Show all 40 lines' });
        expect(button.getAttribute('aria-expanded')).toBe('false');
        expect(button.getAttribute('aria-controls')).toBe(pre(container).id);
        expect(pre(container).id).not.toBe('');

        await user.click(button);
        const less = screen.getByRole('button', { name: 'Show less' });
        expect(less.getAttribute('aria-expanded')).toBe('true');
        expect(surface(container).dataset.fold).toBe('expanded');
        expect(container.querySelector('.code-surface-fade')).toBeNull();
    });

    it('lets the reader scroll the code with the keyboard, under a name', () => {
        const { container } = render(<Block lines={12} />);
        const region = screen.getByRole('region', { name: 'TypeScript code, 12 lines' });
        expect(region).toBe(pre(container));
        expect(region.tabIndex).toBe(0);
        expect(region.getAttribute('aria-live')).toBeNull();
    });

    it('a block without a language is named as code', () => {
        render(<Block lines={3} language="" />);
        expect(screen.getByRole('region', { name: 'Code, 3 lines' })).toBeTruthy();
    });
});

describe('CollapsibleCodeBlock while the answer streams', () => {
    it('keeps a long block to a window that follows the newest line, with a live count', () => {
        const { container } = render(<Block lines={30} live />);
        expect(surface(container).dataset.fold).toBe('streaming-tail');
        expect(container.querySelector('.code-surface-head')!.textContent).toContain('Writing… 30 lines');
    });

    it('a short block just grows', () => {
        const { container } = render(<Block lines={8} live />);
        expect(surface(container).dataset.fold).toBe('growing');
    });

    it('keeps the reader’s expansion while more lines arrive', async () => {
        const user = userEvent.setup();
        const { container, rerender } = render(<Block lines={26} live />);
        await user.click(screen.getByRole('button', { name: 'Show all 26 lines' }));
        rerender(<Block lines={31} live />);
        expect(surface(container).dataset.fold).toBe('expanded');
        expect(screen.getByRole('button', { name: 'Show less' }).getAttribute('aria-expanded')).toBe('true');
    });

    it('folds to the first lines once the answer is complete', () => {
        const { container, rerender } = render(<Block lines={40} live />);
        rerender(<Block lines={40} />);
        expect(surface(container).dataset.fold).toBe('folded');
        expect(pre(container).scrollTop).toBe(0);
    });

    it('keeps the colours of the lines already written while new ones arrive, without waiting', () => {
        const { container, rerender } = render(<Block lines={30} live />);
        expect(container.querySelector('pre .hljs-keyword')).not.toBeNull();
        rerender(<Block lines={31} live />);
        expect(container.querySelector('pre .hljs-keyword')).not.toBeNull();
        expect(pre(container).textContent).toContain('const v30 = 30;');
    });

    it('draws the unfinished last line as plain text after the coloured lines', () => {
        const partial = 'const a = 1;\nconst b = 2;\nconst c = "unfinish';
        const { container } = render(
            <StreamingContext.Provider value={true}>
                <pre><CollapsibleCodeBlock className="language-ts">{partial}</CollapsibleCodeBlock></pre>
            </StreamingContext.Provider>,
        );
        expect(pre(container).textContent).toContain(partial);
        expect(container.querySelectorAll('pre .hljs-keyword').length).toBe(2);
    });

    it('guesses the language of an unlabelled block only once it is complete', () => {
        const sql = 'SELECT id, name\nFROM users\nWHERE active = 1\nORDER BY name;\n';
        const ui = (live: boolean) => (
            <StreamingContext.Provider value={live}>
                <pre><CollapsibleCodeBlock>{sql}</CollapsibleCodeBlock></pre>
            </StreamingContext.Provider>
        );
        const { container, rerender } = render(ui(true));
        expect(container.querySelector('pre [class^="hljs-"]')).toBeNull();
        rerender(ui(false));
        expect(container.querySelector('pre [class^="hljs-"]')).not.toBeNull();
    });

    it('offers Copy only when the code is complete', () => {
        const { rerender } = render(<Block lines={30} live />);
        const copy = screen.getByRole('button', { name: /Copy/ });
        expect(copy.getAttribute('aria-disabled')).toBe('true');
        expect(copy.getAttribute('title')).toBe('Copy is available when the code is complete');
        rerender(<Block lines={30} />);
        expect(screen.getByRole('button', { name: /Copy/ }).getAttribute('aria-disabled')).toBeNull();
    });
});
