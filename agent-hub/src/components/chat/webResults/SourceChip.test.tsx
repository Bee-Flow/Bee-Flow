import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import MarkdownRenderer from '@/components/renderers/MarkdownRenderer';
import { AnswerSourcesContext, isCitationLink, sourceForHref } from './answerSources';
import type { WebSearchSource } from './webResultsModel';

const law: WebSearchSource = {
    url: 'https://www.rijksoverheid.nl/wet/nieuw?ref=x', title: 'New law takes effect on 1 July', host: 'www.rijksoverheid.nl',
    site: 'Rijksoverheid', snippet: '7 Dec 2026 — The law applies to every employer from 1 July.', date: '2026-12-07',
    image: { url: '/api/storage/file/users/u1/images/law.png', width: 640, height: 480 },
};
const news: WebSearchSource = { url: 'https://nos.nl/artikel/1', title: 'What changes for employers', host: 'nos.nl' };

function answer(content: string, sources: readonly WebSearchSource[] = [law, news]) {
    return render(
        <AnswerSourcesContext.Provider value={sources}>
            <MarkdownRenderer content={content} />
        </AnswerSourcesContext.Provider>,
    );
}

const chips = () => document.querySelectorAll('[data-source-chip]');

describe('a citation in an answer is drawn as a source chip', () => {
    afterEach(cleanup);

    it('draws a link to one of the answer\'s sources, written as the site name, as a chip that stays a real link', () => {
        answer('The law takes effect on 1 July ([Rijksoverheid](https://rijksoverheid.nl/wet/nieuw)).');
        expect(chips()).toHaveLength(1);
        const link = screen.getByRole('link', { name: /New law takes effect on 1 July/ });
        expect(link).toHaveAttribute('href', 'https://rijksoverheid.nl/wet/nieuw');
        expect(link).toHaveAttribute('target', '_blank');
        expect(link).toHaveAttribute('rel', 'noopener noreferrer');
        expect(link).toHaveTextContent('Rijksoverheid');
        expect(link).toHaveAccessibleDescription('(opens in a new tab)');
    });

    it('shows the domain without www when the source has no site name, also for a link written as the domain', () => {
        answer('Employers must prepare, see [nos.nl](https://nos.nl/artikel/1).');
        expect(chips()).toHaveLength(1);
        expect(screen.getByRole('link', { name: /What changes for employers/ })).toHaveTextContent('nos.nl');
    });

    it('keeps a link whose words are part of the sentence as an ordinary link', () => {
        answer('As [the government explains in its notice](https://rijksoverheid.nl/wet/nieuw), the law starts in July.');
        expect(chips()).toHaveLength(0);
        const link = screen.getByRole('link', { name: 'the government explains in its notice' });
        expect(link).toHaveAttribute('target', '_blank');
        expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    });

    it('keeps a link to a page that is not among the answer\'s sources exactly as before', () => {
        answer('More at ([Example](https://example.com/page)).');
        expect(chips()).toHaveLength(0);
        expect(screen.getByRole('link', { name: 'Example' })).toHaveAttribute('href', 'https://example.com/page');
    });

    it('draws citations side by side in one pair of parentheses as chips, and the same source cited twice twice', () => {
        answer('It starts in July ([Long title one](https://rijksoverheid.nl/wet/nieuw), [Another title](https://nos.nl/artikel/1)). Really ([Rijksoverheid](https://rijksoverheid.nl/wet/nieuw)).');
        expect(chips()).toHaveLength(3);
    });

    it('shows a preview of the source on keyboard focus and closes it on Escape', async () => {
        const user = userEvent.setup();
        answer('The law takes effect on 1 July ([Rijksoverheid](https://rijksoverheid.nl/wet/nieuw)).');
        expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
        await user.tab();
        const preview = await screen.findByRole('tooltip');
        expect(preview).toHaveTextContent('New law takes effect on 1 July');
        expect(preview).toHaveTextContent('Rijksoverheid');
        expect(preview).toHaveTextContent('The law applies to every employer from 1 July.');
        expect(preview).not.toHaveTextContent('7 Dec 2026 —');
        expect(preview.querySelector('img')).toHaveAttribute('src', expect.stringContaining('/api/storage/file/users/u1/images/law.png'));
        await user.keyboard('{Escape}');
        expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    });

    it('the preview shows the stored icon of the site, and its letters when the source has none', async () => {
        const user = userEvent.setup();
        const icon = '/api/storage/file/users/u1/images/web-icon-law.ico';
        answer('Claim ([Rijksoverheid](https://rijksoverheid.nl/wet/nieuw)) and ([nos.nl](https://nos.nl/artikel/1)).', [{ ...law, image: undefined, icon }, news]);
        await user.tab();
        const pictures = (await screen.findByRole('tooltip')).querySelectorAll('img');
        expect(pictures).toHaveLength(1);
        expect(pictures[0]).toHaveAttribute('src', expect.stringContaining(icon));
        expect(pictures[0]).toHaveAttribute('alt', '');
        await user.tab();
        expect((await screen.findByRole('tooltip')).querySelector('[data-site-mark]')).toHaveTextContent('No');
    });

    it('closes the preview when the focus leaves the chip', async () => {
        const user = userEvent.setup();
        answer('Claim ([Rijksoverheid](https://rijksoverheid.nl/wet/nieuw)) and [elsewhere](https://example.com).');
        await user.tab();
        expect(await screen.findByRole('tooltip')).toBeInTheDocument();
        await user.tab();
        expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    });
});

/** The first paragraph as the reader sees it: its own text, and each chip as ⟨its label⟩. */
function prose(): string {
    const paragraph = document.querySelector('p');
    return Array.from(paragraph?.childNodes ?? []).map((n) => {
        if (n instanceof HTMLElement && n.hasAttribute('data-source-chip')) return `⟨${n.querySelector('a')?.textContent ?? ''}⟩`;
        return n.textContent ?? '';
    }).join('');
}

const LAW = 'https://rijksoverheid.nl/wet/nieuw';
const NEWS = 'https://nos.nl/artikel/1';

describe('the brackets around a group of source chips are not drawn', () => {
    afterEach(cleanup);

    it('drops the parentheses around one chip and keeps the sentence\'s own full stop', () => {
        answer(`The law takes effect on 1 July ([Rijksoverheid](${LAW})).`);
        expect(prose()).toBe('The law takes effect on 1 July ⟨Rijksoverheid⟩.');
    });

    it('drops the parentheses and the comma between two chips', () => {
        answer(`It starts in July ([Long title one](${LAW}), [Another title](${NEWS})).`);
        expect(prose()).toBe('It starts in July ⟨Rijksoverheid⟩⟨nos.nl⟩.');
    });

    it('drops square brackets and a semicolon the same way', () => {
        answer(`It starts in July [[Long title one](${LAW}); [Another title](${NEWS})].`);
        expect(prose()).toBe('It starts in July ⟨Rijksoverheid⟩⟨nos.nl⟩.');
    });

    it('keeps the punctuation after each group, also when the next group follows in the same sentence', () => {
        answer(`First ([Rijksoverheid](${LAW})), then more ([nos.nl](${NEWS}))!`);
        expect(prose()).toBe('First ⟨Rijksoverheid⟩, then more ⟨nos.nl⟩!');
    });

    it('keeps everything as written when one link of the group is not a source of the answer', () => {
        answer(`It starts ([Rijksoverheid](${LAW}), [Example](https://example.com/page)).`);
        expect(prose()).toBe('It starts (⟨Rijksoverheid⟩, Example).');
    });

    it('keeps everything as written when text stands beside the link inside the brackets', () => {
        answer(`Claim (see [Rijksoverheid](${LAW}), page 3).`);
        expect(prose()).toBe('Claim (see ⟨Rijksoverheid⟩, page 3).');
    });

    it('changes nothing outside a chat answer', () => {
        answer(`Claim ([Rijksoverheid](${LAW})).`, []);
        expect(prose()).toBe('Claim (Rijksoverheid).');
    });

    it('leaves a group that is still arriving as it stands', () => {
        answer(`Claim ([Rijksoverheid](${LAW}), [nos`);
        expect(prose()).toBe('Claim (⟨Rijksoverheid⟩, [nos');
    });
});

describe('the chip rule and the source a link opens', () => {
    it('finds the source by page address: scheme, www, query, fragment and closing slash do not matter', () => {
        expect(sourceForHref([law, news], 'http://rijksoverheid.nl/wet/nieuw/#top')).toBe(law);
        expect(sourceForHref([law, news], 'https://rijksoverheid.nl/wet/andere')).toBeNull();
        expect(sourceForHref([], 'https://nos.nl/artikel/1')).toBeNull();
        expect(sourceForHref([law], undefined)).toBeNull();
    });

    it('takes the site name, the domain or the bare address as a citation, and nothing else outside parentheses', () => {
        const href = 'https://rijksoverheid.nl/wet/nieuw';
        expect(isCitationLink({ text: 'RIJKSOVERHEID', href, source: law })).toBe(true);
        expect(isCitationLink({ text: 'www.rijksoverheid.nl', href, source: law })).toBe(true);
        expect(isCitationLink({ text: 'rijksoverheid.nl/wet/nieuw', href, source: law })).toBe(true);
        expect(isCitationLink({ text: 'New law takes effect on 1 July', href, source: law })).toBe(false);
    });

    it('takes a link inside parentheses as a citation only when nothing but links stand beside it', () => {
        const at = (markdown: string, link: string) => ({ markdown, start: markdown.indexOf(link), end: markdown.indexOf(link) + link.length });
        const link = '[New law](https://rijksoverheid.nl/wet/nieuw)';
        const base = { text: 'New law', href: 'https://rijksoverheid.nl/wet/nieuw', source: law };
        expect(isCitationLink({ ...base, ...at(`Claim (${link}).`, link) })).toBe(true);
        expect(isCitationLink({ ...base, ...at(`Claim ([A](https://a.nl), ${link}).`, link) })).toBe(true);
        expect(isCitationLink({ ...base, ...at(`Claim (see ${link}).`, link) })).toBe(false);
        expect(isCitationLink({ ...base, ...at(`Claim (${link}, page 3).`, link) })).toBe(false);
        expect(isCitationLink({ ...base, ...at(`Claim ${link}.`, link) })).toBe(false);
        expect(isCitationLink({ ...base, ...at(`Claim [${link}].`, link) })).toBe(true);
        expect(isCitationLink({ ...base, ...at(`Claim [[A](https://a.nl), ${link}].`, link) })).toBe(true);
        expect(isCitationLink({ ...base, ...at(`Claim (${link}].`, link) })).toBe(false);
    });
});
