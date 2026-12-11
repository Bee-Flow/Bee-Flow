import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { asBuilder } from '../collab/buildRights.testkit';
import ServerTriggersSlot from './ServerTriggersSlot';

/** The triggers in the Logic tab: a builder sees what they are and that the owner sets them up, not the panels. */

it('a builder is told that the owner sets up the triggers, and gets no trigger panel', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    render(asBuilder(<ServerTriggersSlot app={{ id: 'app_1' }} definition={{ screens: [] }} onCommit={() => {}} />));
    const part = screen.getByTestId('logic-server-triggers-owner');
    expect(part).toHaveTextContent('Triggers');
    expect(screen.getByRole('note')).toHaveTextContent('The owner of the app sets up its triggers: they run its actions on the server with the owner’s access.');
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
});
