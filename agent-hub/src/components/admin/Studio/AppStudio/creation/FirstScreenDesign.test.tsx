import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { BuildRightsContext } from '../collab/buildRights';
import type { AppDefinition } from '../inspector/appDefinition';
import { useFirstScreenDesign } from './FirstScreenDesign';

const home = { id: 'scr_home1', name: 'Home', sections: [{ id: 'sec_home1', children: [] }] };
const blank = { screens: [home], design: { logoUrl: '/logo.svg' }, theme: { primary: '#543321' }, nav: { style: 'tabs' } };

function Preview({ app }: { app: AppDefinition }) {
    const { picker, preview } = useFirstScreenDesign(app);
    return <>{picker}<output>{JSON.stringify(preview)}</output></>;
}

describe('the first dashboard of a new app', () => {
    it('previews the complete design without writing to the original and allows a full reset', async () => {
        const user = userEvent.setup();
        const read = () => JSON.parse(screen.getByRole('status').textContent ?? '{}');
        render(<Preview app={blank} />);
        const select = screen.getByRole('combobox', { name: 'App theme' });
        expect(read()).toEqual(blank);
        await user.selectOptions(select, 'midnight');
        expect(read()).toMatchObject({
            design: { preset: 'midnight', font: 'geist', logoUrl: '/logo.svg' },
            theme: { appearance: 'dark', density: 'compact' }, nav: { style: 'rail' },
        });
        expect(blank.theme).toEqual({ primary: '#543321' });
        await user.selectOptions(select, '');
        expect(read()).toEqual(blank);
    });

    it('never applies the design after the blank screen changes or without settings rights', async () => {
        const user = userEvent.setup();
        const view = render(<Preview app={blank} />);
        await user.selectOptions(screen.getByRole('combobox'), 'cloud');
        view.rerender(<Preview app={{ screens: [{ ...home, name: 'Existing' }] }} />);
        expect(screen.queryByRole('combobox')).toBeNull();
        expect(screen.getByRole('status').textContent).not.toContain('cloud');
        view.rerender(<BuildRightsContext.Provider value={{ buildRole: 'builder' }}><Preview app={blank} /></BuildRightsContext.Provider>);
        expect(screen.queryByRole('combobox')).toBeNull();
    });
});
