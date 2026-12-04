import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { EditorChromeContext } from '../editor/EditorChromeContext';
import { stub } from '@/test/mocks';
import type { AppDefinition, AppNode } from './appDefinition';
import BehaviourSummary from './BehaviourSummary';
import { buildChangePrompt } from './describeEffect';
import EventSentence from './EventSentence';
import type { EffectLookups } from './useEffectLookups';
import useTranslation from '@/hooks/useTranslation';

const lookups: EffectLookups = { titleFor: () => null, tableName: (id) => (id === 'tbl_req' ? 'Requests' : null) };
const definition = stub<AppDefinition>({
    screens: [{ id: 'scr_thanks', name: 'Thanks', sections: [] }],
    actions: {
        act_send: { kind: 'sequence', steps: [{ kind: 'create_record', tableId: 'tbl_req' }, { kind: 'navigate', screenId: 'scr_thanks' }] },
    },
});
const button = stub<AppNode>({ id: 'cmp_btn', type: 'button', props: { label: 'Send' }, onClick: 'act_send' });

function renderWithAsk(ui: React.ReactElement) {
    const askAi = vi.fn();
    render(<EditorChromeContext.Provider value={{ askAi }}>{ui}</EditorChromeContext.Provider>);
    return { askAi, user: userEvent.setup() };
}

function Sentence({ ids }: { ids: unknown }) {
    const { t } = useTranslation();
    return (
        <EventSentence
            heading="When clicked"
            actionIds={ids}
            definition={definition}
            lookups={lookups}
            context={{ nodeId: 'cmp_btn', event: 'onClick' }}
            buildPrompt={(current) => buildChangePrompt(t, { type: 'button', label: 'Send', nodeId: 'cmp_btn', event: 'onClick' }, current)}
        />
    );
}

describe('EventSentence', () => {
    it('says what happens and drafts a change request with the action and the slot', async () => {
        const { askAi, user } = renderWithAsk(<Sentence ids="act_send" />);
        expect(screen.getByText('Adds a row to Requests and opens the Thanks screen.')).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Change with AI' }));
        expect(askAi).toHaveBeenCalledWith(
            'On the button “Send” (id cmp_btn), change what happens when it is clicked (now: “Adds a row to Requests and opens the Thanks screen.”, action act_send). I want it to ',
            { nodeId: 'cmp_btn', event: 'onClick', actionId: 'act_send' },
        );
    });

    it('offers "Set up with AI" for an empty slot, and names no action', async () => {
        const { askAi, user } = renderWithAsk(<Sentence ids={null} />);
        expect(screen.getByText('Nothing happens yet')).toBeTruthy();
        await user.click(screen.getByRole('button', { name: 'Set up with AI' }));
        expect(askAi).toHaveBeenCalledWith('On the button “Send” (id cmp_btn), set what happens when it is clicked. I want it to ', { nodeId: 'cmp_btn', event: 'onClick' });
    });

    it('still offers the button outside the editor shell, where it only focuses the composer', async () => {
        render(<Sentence ids="act_send" />);
        await userEvent.setup().click(screen.getByRole('button', { name: 'Change with AI' }));
        expect(screen.getByText('Adds a row to Requests and opens the Thanks screen.')).toBeTruthy();
    });
});

describe('BehaviourSummary', () => {
    it('lists each event of the component, with its sentence', () => {
        renderWithAsk(<BehaviourSummary node={button} definition={definition} lookups={lookups} standalone />);
        expect(screen.getByText('When clicked')).toBeTruthy();
        expect(screen.getByText('Adds a row to Requests and opens the Thanks screen.')).toBeTruthy();
    });

    it('lists the rules as plain lines', () => {
        const hidden = stub<AppNode>({ ...button, visibleWhen: 'form.ok' });
        renderWithAsk(<BehaviourSummary node={hidden} definition={definition} lookups={lookups} standalone />);
        expect(screen.getByRole('list', { name: 'Rules on this component' }).textContent).toMatch(/Only shown when form\.ok/);
    });

    it('says a component with no events has nothing to react to, but only when it is the whole tab', () => {
        const heading = stub<AppNode>({ id: 'cmp_h', type: 'heading', props: { text: 'Hi' } });
        const { unmount } = render(<BehaviourSummary node={heading} definition={definition} lookups={lookups} standalone />);
        expect(screen.getByText(/nothing to react to/)).toBeTruthy();
        unmount();
        render(<BehaviourSummary node={heading} definition={definition} lookups={lookups} standalone={false} />);
        expect(screen.queryByText(/nothing to react to/)).toBeNull();
    });
});
