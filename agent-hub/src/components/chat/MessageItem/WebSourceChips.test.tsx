import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { partial } from '@/test/mocks';
import { AnswerFooter, type AnswerFooterProps } from './MessageBody';
import type { ChatMessage } from './messageTypes';
import { MAX_WEB_CHIPS } from './WebSourceChips';

/** The web pages behind an answer, under it: from the sources each search or page-read step kept. */
const t = ((key: string, fallback?: string, params?: Record<string, unknown>) => Object.entries(params ?? {})
    .reduce((out, [k, v]) => out.split(`{${k}}`).join(String(v)), fallback ?? key)) as AnswerFooterProps['t'];

const source = (n: number) => ({ title: `Page ${n}`, url: `https://site${n}.example/p` });
const search = (sources: unknown[], extra = {}) => ({ name: 'agent_search', args: { query: 'q' }, status: 'done', sources, ...extra });

function footer(msg: Partial<ChatMessage>, over: Partial<AnswerFooterProps> = {}) {
    const message = partial<ChatMessage>({ id: 'a1', role: 'assistant', content: 'Answer.', ...msg });
    return render(<AnswerFooter msg={message} idx={0} allMessages={[message]} sessionSkills={[]} onCitationClick={() => {}}
        showSources showAnswerChips={false} simpleMode={false} hasPrivacyInfo={false} t={t} {...over} />);
}

describe('web source chips under an answer', () => {
    it('shows a chip per page, with its title and site, that opens in a new tab', () => {
        footer({ toolHistory: [search([source(1), source(2)]), { name: 'read_url', args: { url: 'https://site2.example/p' }, status: 'done', sources: [{ title: '', url: 'https://site2.example/p' }] }] });
        const chips = screen.getAllByTestId('web-source-chip');
        expect(chips.map(c => c.getAttribute('href'))).toEqual(['https://site1.example/p', 'https://site2.example/p']);
        expect(chips[0].textContent).toContain('Page 1');
        expect(chips[0].textContent).toContain('site1.example');
        expect(chips[0].getAttribute('target')).toBe('_blank');
        expect(chips[0].getAttribute('rel')).toBe('noopener noreferrer');
        expect(screen.getByText('Sources')).toBeTruthy();
        expect(screen.queryByTestId('web-source-also')).toBeNull();
    });

    it('puts the pages the answer links to first, and the rest under "Also read"', () => {
        footer({ content: 'See [the second page](https://site2.example/p).', toolHistory: [search([source(1), source(2), source(3)])] });
        const chips = screen.getAllByTestId('web-source-chip');
        expect(chips.map(c => c.getAttribute('href'))).toEqual(['https://site2.example/p', 'https://site1.example/p', 'https://site3.example/p']);
        expect(chips.map(c => c.hasAttribute('data-cited'))).toEqual([true, false, false]);
        expect(screen.getByTestId('web-source-also').textContent).toBe('Also read');
    });

    it('shows six, then counts the rest behind a click', async () => {
        footer({ toolHistory: [search(Array.from({ length: 9 }, (_, n) => source(n)))] });
        expect(screen.getAllByTestId('web-source-chip')).toHaveLength(MAX_WEB_CHIPS);
        expect(screen.getByTestId('web-source-more').textContent).toBe('+3 more');
        await userEvent.click(screen.getByTestId('web-source-more'));
        expect(screen.getAllByTestId('web-source-chip')).toHaveLength(9);
    });

    it('is held back where the sources of an answer are (a public embed)', () => {
        footer({ toolHistory: [search([source(1)])] }, { showSources: false });
        expect(screen.queryByTestId('web-source-chips')).toBeNull();
    });

    it('loads nothing from another site: no image, only a letter', () => {
        const { container } = footer({ toolHistory: [search([source(1)])] });
        expect(container.querySelector('img')).toBeNull();
    });

    it('takes no page from a search that failed, and draws nothing when there is none', () => {
        footer({ toolHistory: [search([source(1)], { failed: true })] });
        expect(screen.queryByTestId('web-source-chips')).toBeNull();
    });
});
