import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import HowIGotThisAnswer from './HowIGotThisAnswer';

// What the row says in a language other than English: the depth Auto picked and the privacy count
// come from the dictionary, not from words written into the component.
const NL: Record<string, string> = {
    'tier.fast': 'Snel',
    'chat_flow.tok_noun_protected': 'beschermd',
};
const t = (key: string, fallback?: string, params?: Record<string, unknown>) => {
    const text = NL[key] ?? fallback ?? key;
    return Object.entries(params ?? {}).reduce((out, [k, v]) => out.split(`{${k}}`).join(String(v)), text);
};

describe('How I got this answer, in Dutch', () => {
    it('names the depth Auto picked and the protected count in Dutch', () => {
        const msg = { id: 'a1', role: 'assistant', content: 'Antwoord', autoSelectedTier: 'fast', tokenisationInfo: { count: 3, action: 'protected' } };
        render(<HowIGotThisAnswer msg={msg} idx={0} allMessages={[msg]} t={t} />);
        expect(screen.getByText('Auto → Snel')).toBeInTheDocument();
        expect(screen.getByText(/3 beschermd/)).toBeInTheDocument();
    });
});
