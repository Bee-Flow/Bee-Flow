// One directory behind More (./ToolboxPlace.tsx): headed by its own name, the directory below it.
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import ToolboxPlace, { type ToolboxTab } from './ToolboxPlace';

const renderPlace = (tab: ToolboxTab, library?: { toolbar?: React.ReactNode }) => render(<ToolboxPlace tab={tab} library={library}><p>the {tab} directory</p></ToolboxPlace>);

describe('a directory behind More', () => {
    it.each<[ToolboxTab, string]>([['apps', 'Applications'], ['forms', 'Forms'], ['webpages', 'Webpages']])('%s is headed %s, once, without tabs', (tab, name) => {
        renderPlace(tab);
        expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual([name]);
        expect(screen.queryByRole('tablist')).toBeNull();
        expect(screen.getByTestId('toolbox-place')).toHaveTextContent(`the ${tab} directory`);
    });

    it('a plain library (the webpages) hands its toolbar to the page', () => {
        renderPlace('webpages', { toolbar: <button type="button">Filter</button> });
        expect(screen.getByRole('button', { name: 'Filter' })).toBeVisible();
        expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    });
});
