/**
 * A colleague's agent the viewer may not open arrives from GET /agents/all?restricted=1
 * as name and owner only (`restricted: true`). The overview shows who is building it
 * and does not offer to open or delete it: the server would refuse both.
 */
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

vi.mock('@/hooks/useTranslation', () => import('@/test/useTranslationMock'));
vi.mock('../AgentWizard/AgentEditorBootstrapContext', () => ({
    AgentEditorBootstrapProvider: ({ children }: { children?: ReactNode }) => <>{children}</>,
    useAgentEditorBootstrap: () => ({ categories: [], orgGroups: [] }),
}));

import AgentOverview from './AgentOverview';

const t = ((key: string, fallback: string, params?: Record<string, string>) => {
    let out = typeof fallback === 'string' ? fallback : key;
    for (const [k, v] of Object.entries(params || {})) out = out.replace(`{${k}}`, v);
    return out;
}) as never;

const OWN = { id: 'm1', name: 'My helper', can_edit: true, config: {} };
const DRAFT = { id: 'd1', name: 'Contract reviewer', owner_id: 'sam', owner_name: 'Sam Colleague', is_published: false, can_edit: false, restricted: true };

afterEach(cleanup);

describe('an agent the viewer cannot open', () => {
    it('shows its name and maker, and that it is still a draft', () => {
        render(<AgentOverview t={t} agents={[OWN, DRAFT]} onOpen={() => {}} onDelete={() => {}} />);
        const card = screen.getByTestId('agent-card-restricted');
        expect(card.textContent).toContain('Contract reviewer');
        expect(card.textContent).toContain('Made by Sam Colleague');
        expect(card.textContent).toContain('Still a draft. Only its maker or an admin can open it.');
        expect(screen.getAllByTestId('agent-card')).toHaveLength(1);
    });

    it('offers no way in: no open button, no bin', async () => {
        const onOpen = vi.fn();
        const onDelete = vi.fn();
        render(<AgentOverview t={t} agents={[DRAFT]} onOpen={onOpen} onDelete={onDelete} />);
        const card = screen.getByTestId('agent-card-restricted');
        expect(card.querySelector('button')).toBeNull();
        await userEvent.click(card);
        expect(onOpen).not.toHaveBeenCalled();
    });

    it('names no one when the maker could not be named', () => {
        render(<AgentOverview t={t} agents={[{ ...DRAFT, owner_name: null }]} onOpen={() => {}} />);
        expect(screen.getByTestId('agent-card-restricted').textContent).toContain('Made by a colleague');
    });
});
