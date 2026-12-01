import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { RetryTierMenu } from './MessageActionsRow';

describe('the retry menu', () => {
    it('is headed with the name of the button that opens it', () => {
        const t = (key: string, fallback?: string) => (key === 'chat.msg.retry_other_model' ? 'Same name as the button' : fallback ?? key);
        render(
            <RetryTierMenu idx={0} onRetry={vi.fn()} setShowRetryMenu={vi.fn()} retryMenuRef={{ current: null }}
                retryMenuPos={{ top: 0, left: 0 }} modelTiers={{}} t={t as never} />,
        );
        expect(screen.getByText('Same name as the button')).toBeInTheDocument();
    });
});
