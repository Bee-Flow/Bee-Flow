import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { tEn } from '../flow/stepPhrases.testSupport';
import { stub } from '@/test/mocks';
import type { AppDefinition } from './appDefinition';
import AutomaticBehaviour from './AutomaticBehaviour';
import { automaticRows } from './automaticRows';

const def = (extra: Record<string, unknown>) => stub<AppDefinition>({
    screens: [{ id: 'scr_home', name: 'Home', sections: [], ...(extra.screen as object) }, { id: 'scr_done', name: 'Done', sections: [] }],
    actions: { act_a: { kind: 'navigate', screenId: 'scr_done' }, act_t: { kind: 'toast', message: 'Tick' } },
    ...(extra.app as object),
});

describe('automaticRows', () => {
    it('reads screen open, timers, watchers and triggers from the definition alone', () => {
        const rows = automaticRows(def({
            screen: { events: { onOpen: 'act_a' }, timers: [{ id: 'tm1', everySeconds: 30, actionId: 'act_t' }, { id: 'tm2', everySeconds: 1, actionId: 'act_t' }] },
            app: {
                watchers: [{ id: 'w1', expr: 'vars.n > 3', actionId: 'act_t' }],
                triggers: [
                    { id: 'tr1', kind: 'schedule', actionId: 'act_t', schedule: { everyMinutes: 60 } },
                    { id: 'tr2', kind: 'webhook', actionId: 'act_t' },
                    { id: 'tr3', kind: 'record', actionId: 'act_t', tableId: 'tbl_x', on: ['create'] },
                ],
            },
        }), tEn, (id) => (id === 'tbl_x' ? 'Requests' : null));
        expect(rows.map((r) => r.heading)).toEqual([
            'When the “Home” screen opens',
            'Every 30 seconds while the “Home” screen is open',
            'Every second while the “Home” screen is open',
            'When a watched value changes',
            'Every 60 minutes',
            'When a webhook arrives',
            'When a row is added to Requests',
        ]);
    });
});

describe('AutomaticBehaviour', () => {
    it('shows a sentence per automatic thing, with Change with AI', () => {
        render(<AutomaticBehaviour definition={def({ screen: { events: { onOpen: 'act_a' } } })} />);
        expect(screen.getByText('When the “Home” screen opens')).toBeTruthy();
        expect(screen.getByText('Opens the Done screen.')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'Change with AI' })).toBeTruthy();
    });

    it('says nothing runs by itself when nothing does', () => {
        render(<AutomaticBehaviour definition={def({})} />);
        expect(screen.getByText('Nothing runs by itself in this app yet.')).toBeTruthy();
        expect(screen.queryByRole('button')).toBeNull();
    });
});
