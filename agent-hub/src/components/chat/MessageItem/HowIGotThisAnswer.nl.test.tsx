import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import HowIGotThisAnswer, { modelNameOf } from './HowIGotThisAnswer';

// The depth Auto picked and the privacy status come from the dictionary.
const NL: Record<string, string> = {
    'tier.fast': 'Snel',
    'privacy.action_protected': 'Privacy actief',
    'chat_flow.tok_why_protected': 'Het AI-model ziet beschermde gegevens in dit gesprek als plaatshouders.',
    'chat_flow.tok_label_hidden': '{count} verborgen voor de AI',
    'chat_flow.tok_label_put_back': '{count} teruggezet',
};
const t = (key: string, fallback?: string, params?: Record<string, unknown>) => {
    const text = NL[key] ?? fallback ?? key;
    return Object.entries(params ?? {}).reduce((out, [k, v]) => out.split(`{${k}}`).join(String(v)), text);
};

describe('How I got this answer, in Dutch', () => {
    it('shows the chosen depth, model name and conversation privacy status in Dutch', () => {
        const msg = { id: 'a1', role: 'assistant', content: 'Antwoord', autoSelectedTier: 'fast', modelId: 'vendor/model-fast-1', tokenisationInfo: { count: 3, action: 'protected' } };
        render(<HowIGotThisAnswer msg={msg} idx={0} allMessages={[msg]} t={t} />);
        expect(screen.getByText('Auto → Snel')).toBeInTheDocument();
        expect(screen.getByTestId('answer-model')).toHaveTextContent('model-fast-1');
        const chip = screen.getByTestId('answer-privacy-chip');
        expect(chip).toHaveTextContent('Privacy actief');
        expect(chip).toHaveAttribute('title', NL['chat_flow.tok_why_protected']);
    });

    it('says "put back" for placeholders restored in the answer, and "hidden" for what this message hid', () => {
        const restored = { id: 'a1', role: 'assistant', content: 'x', tokenisationInfo: { count: 2, action: 'restore' } };
        const { unmount } = render(<HowIGotThisAnswer msg={restored} idx={0} allMessages={[restored]} t={t} />);
        expect(screen.getByTestId('answer-privacy-chip')).toHaveTextContent('2 teruggezet');
        unmount();
        const hidden = { id: 'a2', role: 'assistant', content: 'x', tokenisationInfo: { count: 1, action: 'tokenise' } };
        render(<HowIGotThisAnswer msg={hidden} idx={0} allMessages={[hidden]} t={t} />);
        expect(screen.getByTestId('answer-privacy-chip')).toHaveTextContent('1 verborgen voor de AI');
        expect(screen.queryByTestId('answer-model')).toBeNull();
    });

    it('a model id is shown by its own name', () => {
        expect([modelNameOf('host/vendor/model-1'), modelNameOf('model-2'), modelNameOf(undefined), modelNameOf('')]).toEqual(['model-1', 'model-2', '', '']);
    });
});
