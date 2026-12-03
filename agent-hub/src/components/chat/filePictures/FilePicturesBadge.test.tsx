import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { interpolate } from '@/hooks/useTranslation';
import { UserPrivacyRow } from '../MessageItem/MessageChrome';

const t = (_key: string, en?: unknown, params?: Record<string, unknown>) => interpolate(String(en ?? ''), params as never);
const ROW = { filename: 'Offer.pdf', action: 'pass', reason: 'pages_covered', count: 3, mentions: 3, byCategory: {}, pages: {}, pagesShown: [1, 2], pagesNotShown: 1 };

describe('the trust row of page pictures under the user message', () => {
    it('live: "Pages shown to the AI with 3 values covered", and per file which pages', async () => {
        const messages = [{ id: 'u1', role: 'user', content: 'Check this', filePictureRows: [ROW] }, { id: 'a1', role: 'assistant', content: '' }];
        render(<UserPrivacyRow msg={messages[0] as never} allMessages={messages as never} idx={0} t={t as never} />);
        const pill = screen.getByRole('button', { name: /Pages shown to the AI with 3 values covered/ });
        await userEvent.click(pill);
        expect(screen.getByText('Offer.pdf: page 1, 2 went to the AI as a picture, with 3 values covered by Privacy Shield')).toBeInTheDocument();
        expect(screen.getByText('1 pages were not shown to the AI, because Privacy Shield could not check them')).toBeInTheDocument();
    });

    it('after a reload: read from the stored answer; one value is said as one', () => {
        const messages = [
            { id: 'u1', role: 'user', content: 'Check this' },
            { id: 'a1', role: 'assistant', content: 'Done', tokenisationInfo: { count: 1, attachments: [{ ...ROW, count: 1, pagesNotShown: 0 }] } },
        ];
        render(<UserPrivacyRow msg={messages[0] as never} allMessages={messages as never} idx={0} t={t as never} />);
        expect(screen.getByTestId('file-pictures-row')).toHaveTextContent('Pages shown to the AI with 1 value covered');
    });
});
