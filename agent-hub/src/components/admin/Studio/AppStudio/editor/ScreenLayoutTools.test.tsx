import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { codeApp, inCodeEditor } from '../code/codeEditor.testkit';
import { BuildRightsContext } from '../collab/buildRights';
import type { AppDefinition } from '../inspector/appDefinition';
import { changeCodeLayout, pageAfterLayoutEdit } from '../state/codeLayout';
import { duplicateNode, removeNode } from '../state/definitionOps';
import ScreenLayoutTools from './ScreenLayoutTools';

const id = 'scr_orders';
const instance = {
    id: 'cmp_orders', type: 'code_component',
    props: { component: 'OrderTable', events: { approve: 'act_approve1' }, values: { title: 'Review' } },
    style: { padding: 8, span: 8 },
};
const page = {
    id, name: 'Orders', visibleToRoles: ['admin'], maxWidth: 'medium',
    sections: [{ id: 'sec_orders', style: { gap: 12 }, children: [instance] }],
};
const app = () => codeApp({ homeScreenId: id, screens: [page] });

describe('Using a custom screen on its own or next to other controls', () => {
    it('switches both ways without changing permissions, bindings or the target of an AI edit', async () => {
        const onCommit = vi.fn<(next: AppDefinition) => void>();
        const askAi = vi.fn();
        const user = userEvent.setup();
        const { unmount } = render(inCodeEditor(<ScreenLayoutTools onCommit={onCommit} />, app(), { hasAssistant: true, askAi }));
        await user.click(screen.getByRole('button', { name: 'Fill screen' }));
        const full = onCommit.mock.calls[0][0];
        expect(full.screens?.[0]).toMatchObject({
            id, kind: 'code', maxWidth: 'full', visibleToRoles: ['admin'],
            sections: [{ id: 'sec_orders', style: { height: 'fill', gap: 12 },
                children: [{ ...instance, style: { height: 'fill', padding: 8, span: 12 } }] }],
        });
        unmount();
        render(inCodeEditor(<ScreenLayoutTools onCommit={onCommit} />, full, { hasAssistant: true, askAi }));
        expect(screen.queryByRole('button', { name: 'All components' })).toBeNull();
        await user.click(screen.getByRole('button', { name: 'Change with AI' }));
        expect(askAi).toHaveBeenCalledWith(expect.stringContaining('Orders'), { nodeId: instance.id });
        await user.click(screen.getByRole('button', { name: 'Use in a page' }));
        const section = onCommit.mock.calls[1][0].screens?.[0].sections?.[0];
        expect(section?.style).toEqual({ gap: 12 });
        expect(section?.children).toEqual([{ ...instance, style: { span: 12, padding: 8 } }]);
    });

    it('does not offer code tools to an editor without the required right', () => {
        render(inCodeEditor(
            <BuildRightsContext.Provider value={{ buildRole: 'builder', rights: { code_write: false } }}>
                <ScreenLayoutTools onCommit={vi.fn()} />
            </BuildRightsContext.Provider>, changeCodeLayout(app(), id)));
        expect(screen.getByText('Custom screen')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Open code' })).toBeNull();
    });

    it('does not replace another control, make a public code page or enable disabled code', () => {
        for (const draft of [
            { ...app(), publicAccess: { entryScreenId: id } },
            { ...app(), publicAccess: { screenIds: [id] } },
            { ...app(), code: { off: 'disabled' } },
            { ...app(), screens: [{ ...page, kind: 'dashboard' }] },
            duplicateNode(app(), instance.id).def,
        ]) {
            expect(changeCodeLayout(draft!, id)).toBe(draft);
        }
    });

    it('keeps delete and duplicate from leaving an invalid code screen', () => {
        const before = changeCodeLayout(app(), id);
        expect(pageAfterLayoutEdit(before, before)).toBe(before);
        const deleted = pageAfterLayoutEdit(before, removeNode(before, instance.id)!);
        expect(deleted.screens?.[0].kind).toBeUndefined();
        expect(deleted.screens?.[0].sections?.[0].children).toHaveLength(0);
        const copy = pageAfterLayoutEdit(before, duplicateNode(before, instance.id).def!);
        expect(copy.screens?.[0].kind).toBeUndefined();
        expect(copy.screens?.[0].sections?.[0].children).toHaveLength(2);
        expect(before.screens?.[0].kind).toBe('code');
    });
});
