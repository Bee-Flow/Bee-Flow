import { useLayoutEffect } from 'react';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { singleCodeNode } from '@shared/appDefinition/codeOps.mjs';
import useDraftHistory from '@/hooks/useDraftHistory';
import { setDemoTransport } from '@/utils/helpers';
import { codeApp, inCodeEditor, serveCode, stopServing, type CodeRequest } from '../code/codeEditor.testkit';
import { BuildRightsContext } from '../collab/buildRights';
import type { AppDefinition } from '../inspector/appDefinition';
import { useAppEditor } from '../state/AppEditorContext';
import { BLANK_APP, KITCHEN_SINK } from '../state/sampleDefinitions';
import AddSectionButton from './AddSectionButton';
import type { EditorChromeValue } from './EditorChromeContext';
import ScreenLayoutTools from './ScreenLayoutTools';
import ScreenTabs from './ScreenTabs';

const key = 'Part6789abcdef01';
const label = 'Activity summary';
const visual = { label, visual: true, events: { open: {} } };
const createdPin = { tree: 'tree-next', build: 'build-next', schema: 'schema-next' };
const full = 'Fill screen with a component';
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const withComponent = (extra: AppDefinition = {}) => codeApp({ codeComponents: { [key]: visual }, ...extra });
type Editor = ReturnType<typeof useAppEditor>;

function editor(definition = withComponent(), chrome: Partial<EditorChromeValue> = {}, owner = true) {
    const user = userEvent.setup();
    const onCommit = vi.fn<(next: AppDefinition) => void>();
    const askAi = vi.fn();
    let state: Editor;
    function Surface() {
        const current = useAppEditor();
        useLayoutEffect(() => { state = current; });
        const { definition: draft, dispatch } = current;
        const history = useDraftHistory({
            currentDraft: draft,
            apply: next => dispatch({ type: 'set_definition', definition: next }),
        });
        const commit = (next: AppDefinition) => {
            onCommit(next);
            history.commit(next);
        };
        return (
            <BuildRightsContext.Provider value={{ buildRole: owner ? 'owner' : 'builder' }}>
                <ScreenTabs onCommit={commit} />
                <ScreenLayoutTools onCommit={commit} />
                {!draft?.screens?.length && <AddSectionButton screen={null} definitionRef={{ current: draft }} onCommit={commit} disabled={false} />}
                <button type="button" disabled={!history.canUndo} onClick={history.undo}>Undo</button>
                <button type="button" disabled={!history.canRedo} onClick={history.redo}>Redo</button>
            </BuildRightsContext.Provider>
        );
    }
    const view = render(inCodeEditor(<Surface />, definition, { hasAssistant: true, askAi, ...chrome }));
    return { user, onCommit, askAi, current: () => state, ...view };
}

function createComponent(req: CodeRequest) {
    const { name, label: title } = (req.body as { create: { name: string; label: string } }).create;
    return { body: { name, declaration: { visual: true, label: title }, pin: createdPin } };
}

afterEach(stopServing);

describe('Make a full screen in the regular editor', () => {
    it('reuses a component in a template, selects it and points edits to the new placement', async () => {
        const template = withComponent(KITCHEN_SINK);
        const { user, current, onCommit, askAi } = editor(template);
        await user.click(button('Add screen'));
        const picker = within(screen.getByRole('dialog'));
        expect(picker.getByRole('button', { name: 'Blank screen' })).toBeVisible();
        expect(picker.queryByText(/code|Part6789|React|Vite/)).toBeNull();
        await user.click(picker.getByRole('button', { name: label }));
        expect(onCommit).toHaveBeenCalledTimes(1);
        const next = current().definition!;
        expect(next.codeComponents).toBe(template.codeComponents);
        expect(next.code).toBe(template.code);
        expect(next.actions).toBe(template.actions);
        expect(next.homeScreenId).toBe(template.homeScreenId);
        expect(next.screens?.slice(0, -1)).toEqual(template.screens);
        const added = next.screens!.at(-1)!;
        expect(added).toMatchObject({ name: label, kind: 'code', maxWidth: 'full', showInNav: true });
        const node = singleCodeNode(added)!;
        expect(node).toMatchObject({ props: { component: key }, style: { span: 12, height: 'fill' } });
        expect(current()).toMatchObject({ screenId: added.id, selectedNodeId: node.id });
        expect(screen.queryByRole('button', { name: /Open code|All components/ })).toBeNull();
        await user.click(button('Change with AI'));
        expect(askAi).toHaveBeenCalledWith(expect.stringContaining(label), { nodeId: node.id });

        await user.click(button(/^Dashboard/));
        expect(current().selectedNodeId).toBeNull();
        await user.click(button(label));
        expect(current().selectedNodeId).toBe(node.id);
        await user.click(button('Use in a page'));
        expect(current().definition!.screens!.at(-1)!.kind).toBeUndefined();
        await user.click(button('Insert'));
        expect(button('All components')).toBeVisible();
        await user.click(button('Fill screen'));
        expect(singleCodeNode(current().definition!.screens!.at(-1))?.id).toBe(node.id);
    });

    it('starts on an empty home screen without replacing it, retaining access and navigation with undo and redo', async () => {
        const home = { ...BLANK_APP.screens![0], visibleToRoles: ['reviewer'], showInNav: false };
        const before = { ...BLANK_APP, screens: [home] };
        const flush = vi.fn(async () => ({ ok: true }));
        const requests = serveCode(createComponent);
        const { user, current, onCommit } = editor(before, { flush });
        await user.click(button('Screen options for Home'));
        await user.click(screen.getByRole('menuitem', { name: full }));
        expect(screen.queryByRole('button', { name: 'Blank screen' })).toBeNull();
        await user.type(screen.getByLabelText('New component name'), '  Status  {Enter}');
        await screen.findByRole('button', { name: 'Use in a page' });
        expect(flush).toHaveBeenCalledOnce();
        const posts = requests.filter(r => r.method === 'POST');
        expect(posts).toHaveLength(1);
        expect(posts[0].body).toMatchObject({ create: { label: 'Status', name: expect.stringMatching(/^Part[0-9a-f]{12}$/) } });
        expect(onCommit).toHaveBeenCalledOnce();
        const after = current().definition!;
        expect(after.code).toEqual(createdPin);
        const [componentName] = Object.keys(after.codeComponents!);
        expect(after.codeComponents).toEqual({ [componentName]: { label: 'Status', visual: true } });
        expect(after.homeScreenId).toBe(home.id);
        expect(after.screens).toHaveLength(1);
        expect(after.screens![0]).toMatchObject({
            id: home.id, name: home.name, visibleToRoles: ['reviewer'], showInNav: false, kind: 'code',
            sections: [{ id: home.sections![0].id, style: { gap: 3, height: 'fill' } }],
        });
        expect(singleCodeNode(after.screens![0])).toMatchObject({ id: current().selectedNodeId, props: { component: componentName } });
        await user.click(button('Undo'));
        expect(current().definition).toEqual(before);
        expect(button('Undo')).toBeDisabled();
        await user.click(button('Redo'));
        expect(current().definition).toEqual(after);
        await user.click(button(/^Home/));
        expect(current().selectedNodeId).toBe(singleCodeNode(after.screens![0])?.id);
    });

    it('starts an app with no screens and makes the first visual screen its home', async () => {
        const { user, current } = editor(withComponent({ screens: [], homeScreenId: 'old' }));
        await user.click(button('Add a screen'));
        await user.click(button(label));
        const first = current().definition!.screens![0];
        expect(first).toMatchObject({ kind: 'code', name: label });
        expect(current().definition!.homeScreenId).toBe(first.id);
        expect(current().screenId).toBe(first.id);
        expect(current().selectedNodeId).toBe(singleCodeNode(first)?.id);
    });

    it('still offers plain screens and does not ask the builder to create anything', async () => {
        const { user, current, onCommit, askAi } = editor();
        await user.click(button('Add screen'));
        await user.click(button('Blank screen'));
        expect(onCommit).toHaveBeenCalledOnce();
        const second = current().definition!.screens![1];
        expect(second).toMatchObject({ name: 'Screen 2', sections: [{ children: [] }] });
        expect(second.kind).toBeUndefined();
        expect(current().screenId).toBe(second.id);
        expect(askAi).not.toHaveBeenCalled();
    });

    it('keeps new placements separate and distinguishes screens with the same component', async () => {
        const { user, current } = editor();
        await user.click(button('Insert'));
        await user.click(button('Reusable components'));
        await user.type(screen.getByLabelText('New component name'), 'ACTIVITY SUMMARY');
        expect(button('Create and add')).toBeDisabled();
        await user.click(button(label));
        const first = current().definition!.screens![0];
        expect(first.kind).toBeUndefined();
        const oldId = singleCodeNode(first)!.id;
        await user.click(button('Add screen'));
        await user.click(button(label));
        await user.click(button('Add screen'));
        await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: label }));
        const pages = current().definition!.screens!;
        expect(pages.map(page => page.name)).toEqual(['Home', label, label + ' 2']);
        expect(new Set(pages.map(page => singleCodeNode(page)?.id)).size).toBe(3);
        expect(singleCodeNode(pages[0])?.id).toBe(oldId);
    });
});

describe('A screen choice respects the app and pending edits', () => {
    it('never silently inserts a blank screen when the first click beats the server response', async () => {
        let finish!: (response: Response) => void;
        const ready = new Promise<Response>(resolve => { finish = resolve; });
        setDemoTransport(url => String(url).endsWith('/code') ? ready : Promise.resolve(new Response('{}')));
        const { user, current, onCommit } = editor(withComponent(), { appId: 'app_wait' });
        await user.click(button('Add screen'));
        expect(screen.getByText('Loading reusable components…')).toBeVisible();
        expect(button('Blank screen')).toBeEnabled();
        expect(onCommit).not.toHaveBeenCalled();
        await act(async () => finish(Response.json({ off: null, files: [], components: [key] })));
        await user.click(await screen.findByRole('button', { name: label }));
        expect(current().definition!.screens![1].kind).toBe('code');
    });

    it('does not replace a screen another edit filled while the picker was open', async () => {
        const { user, current, onCommit } = editor();
        await user.click(button('Screen options for Home'));
        await user.click(screen.getByRole('menuitem', { name: full }));
        const other = withComponent({ screens: [{ id: 'scr_home01', name: 'Home',
            sections: [{ id: 'sec_home01', children: [{ id: 'cmp_new', type: 'heading' }] }] }] });
        act(() => current().dispatch({ type: 'set_definition', definition: other }));
        expect(screen.getByText(/This screen has changed/)).toBeVisible();
        expect(screen.queryByRole('button', { name: label })).toBeNull();
        expect(onCommit).not.toHaveBeenCalled();
        expect(current().definition).toBe(other);
    });

    it.each([
        { reason: 'builder', owner: false, draft: withComponent() },
        { reason: 'disabled', owner: true, draft: withComponent({ code: { off: 'Disabled here' } }) },
    ])('keeps the original add button for $reason', async ({ owner, draft }) => {
        const { user, current } = editor(draft, {}, owner);
        await user.click(button('Screen options for Home'));
        expect(screen.queryByRole('menuitem', { name: full })).toBeNull();
        await user.keyboard('{Escape}');
        await user.click(button('Add screen'));
        expect(screen.queryByRole('dialog')).toBeNull();
        expect(current().definition!.screens![1].name).toBe('Screen 2');
    });

    it('does not replace a public page, the contents of a template or a dashboard', async () => {
        const draft = withComponent({
            publicAccess: { screenIds: ['scr_public'] },
            screens: [
                { id: 'scr_public', name: 'Public', sections: [] },
                { id: 'scr_dashboard', name: 'Dashboard', kind: 'dashboard', sections: [] },
                { id: 'scr_existing', name: 'Existing', sections: [{ id: 'sec_one', children: [{ id: 'cmp_title', type: 'heading' }] }] },
            ],
        });
        const { user } = editor(draft);
        for (const page of draft.screens!) {
            await user.click(button('Screen options for ' + page.name));
            expect(screen.getByRole('menuitem', { name: 'Rename' })).toBeVisible();
            expect(screen.queryByRole('menuitem', { name: full })).toBeNull();
            await user.keyboard('{Escape}');
        }
    });

    it('leaves the draft intact and the choice open if pending edits cannot be saved', async () => {
        const requests = serveCode(createComponent);
        const flush = vi.fn(async () => ({ ok: false }));
        const { user, onCommit } = editor(codeApp(), { flush });
        await user.click(button('Add screen'));
        expect(within(screen.getByRole('dialog')).queryByText(/Order table|OrderTable/)).toBeNull();
        await user.type(screen.getByLabelText('New component name'), 'Totals');
        await user.click(button('Create full screen'));
        expect(await screen.findByRole('alert')).toHaveTextContent('Could not add the component');
        expect(screen.getByLabelText('New component name')).toHaveValue('Totals');
        expect(onCommit).not.toHaveBeenCalled();
        expect(requests.some(r => r.method === 'POST')).toBe(false);
        flush.mockResolvedValueOnce({ ok: true });
        await user.click(button('Create full screen'));
        await screen.findByRole('button', { name: 'Use in a page' });
        expect(onCommit.mock.calls[0][0].screens![1]).toMatchObject({ name: 'Totals', kind: 'code' });
    });

    it('explains an unavailable sandbox and keeps the original screen and requested name', async () => {
        serveCode(() => ({ status: 503, body: { code: 'studio_compiler_isolation', error: 'Unavailable' } }));
        const { user, onCommit } = editor();
        await user.click(button('Add screen'));
        await user.type(screen.getByLabelText('New component name'), 'Expenses{Enter}');
        expect(await screen.findByRole('alert')).toHaveTextContent('Your app is unchanged');
        expect(screen.getByLabelText('New component name')).toHaveValue('Expenses');
        expect(onCommit).not.toHaveBeenCalled();
    });

    it('ignores a late result after the draft changed and locks new screens while AI is editing', async () => {
        let finish!: () => void;
        serveCode(req => new Promise(resolve => { finish = () => resolve(createComponent(req)); }));
        const { user, current, onCommit } = editor();
        await user.click(button('Add screen'));
        await user.type(screen.getByLabelText('New component name'), 'Trends{Enter}');
        expect(button('Saving…')).toHaveAttribute('aria-busy', 'true');
        const incoming = withComponent({ meta: { name: 'A new version' } });
        act(() => current().dispatch({ type: 'set_definition', definition: incoming }));
        await act(async () => finish());
        expect(await screen.findByRole('alert')).toBeVisible();
        expect(onCommit).not.toHaveBeenCalled();
        expect(current().definition).toBe(incoming);
        await user.keyboard('{Escape}');
        act(() => current().dispatch({ type: 'set_stream_lock', streamLock: true }));
        expect(button('Add screen')).toBeDisabled();
    });
});
