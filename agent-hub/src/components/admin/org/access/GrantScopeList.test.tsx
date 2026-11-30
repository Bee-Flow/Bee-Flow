import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import GrantScopeList from './GrantScopeList';

describe('GrantScopeList', () => {
    it('says what the number next to "All members" counts, so it does not read as a head count', () => {
        render(
            <GrantScopeList
                everyoneId="everyone" scope="everyone" onSelect={() => {}}
                groups={[]} filteredGroups={[]} query="" onQuery={() => {}}
                grantCount={() => 18}
            />,
        );
        const badge = screen.getByTestId('grant-count');
        expect(badge.textContent).toBe('18 granted');
    });
});
