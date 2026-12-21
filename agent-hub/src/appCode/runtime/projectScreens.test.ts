// @vitest-environment node
import { expect, it } from 'vitest';
import editor from 'virtual:app-code-editor-runtime';
import published from 'virtual:app-code-runtime';
import { runFrame, until } from '@/marketing/reactBlock/runtime/frameTestkit';
import { projectModule } from '@/components/admin/Studio/AppStudio/runtime/components/codeComponent/appCodeFrame';

const screens = `
    const React = require('react');
    const {jsx, jsxs} = require('react/jsx-runtime');
    const {Button, TextField} = require('@beeflow/ui');
    const Context = React.createContext(null);
    const mounted = new Set();
    function Root({children}) {
        const [draft, write] = React.useState('');
        return jsxs(Context.Provider, {value: draft, children:[
            jsx(TextField, {'data-bf-part':'input', 'data-bf-control':'TextField', value:draft, label:'Draft', onChange:write}),
            children
        ]});
    }
    function Page({title}) {
        const draft = React.useContext(Context);
        React.useEffect(() => {
            mounted.add(title);
            document.body.dataset.ready = title;
            return () => mounted.delete(title);
        }, []);
        return jsxs('article', {children:[
            jsx('h1', {'data-bf-part':'title', children:title + ': ' + draft}),
            jsx(Button, {'data-bf-part':'check', 'data-bf-control':'Button', children:'Check',
                onClick: e => e.currentTarget.textContent = [...mounted].join(', ') })
        ]});
    }
    module.exports = {__bfRoot:Root, First:Page, Second:Page};
`;

function project(runtime: string, compiled: string) {
    const { dom, posted } = runFrame({ runtime, compiled, policy: 'sealed', props: {} });
    const w = dom.window;
    const set = (props: unknown) => w.dispatchEvent(new w.MessageEvent('message', {
        source: w.parent, data: { type: 'bf-react-props', props },
    }));
    return { doc: w.document, w, posted, set };
}

it.each([['editor', editor], ['viewer', published]])('%s keeps context, cleans up the old leaf and renders the SDK controls in place', async (_, runtime) => {
    const { doc, w, set } = project(runtime, projectModule(screens));
    const show = (name: string) => set({ title: name,
        __bfScreen: { name, instance: 'i' + name, screenId: 's' + name },
        __bfStudio: { changes: { input: { text: 'Notes' }, check: { color: '#222222' } } },
    });
    try {
        show('First');
        await until(() => !!doc.querySelector('input'));
        const input = doc.querySelector('input')!;
        expect(doc.querySelector('[data-bf-part=input]')?.textContent).toBe('Notes');
        Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype, 'value')?.set?.call(input, 'local');
        input.dispatchEvent(new w.Event('input', { bubbles: true }));
        await until(() => doc.querySelector('h1')?.textContent === 'First: local');
        for (const name of ['Second', 'First']) {
            show(name);
            await until(() => doc.body.dataset.ready === name && doc.querySelector('h1')?.textContent === name + ': local');
            expect(doc.querySelector('input')).toBe(input);
            const button = doc.querySelector('button')!;
            expect(button.dataset.bfPart).toBe('check');
            expect(button.style.color).toBe('rgb(34, 34, 34)');
            button.click();
            expect(button.textContent).toBe(name);
        }
    } finally { w.close(); }
});

it('selects by keyboard in edit mode, binds the right row through a nested component after sorting', async () => {
    const { doc, w, set, posted } = project(editor, `
        const {jsx} = require('react/jsx-runtime');
        function Option() { return jsx('button', { 'data-bf-part':'choice', children: 'Option' }); }
        module.exports.default = ({rows}) => rows.map(row => jsx(Option, {'data-bf-row':row}, row.id));
    `);
    const rows = [{ id:'a', name:'Alpha' }, { id:'b', name:'Beta' }];
    const changes = { choice: { field:'item.name', event:'select' } };
    try {
        set({ rows, __bfStudio: { changes, editing:true, instance:'here', version:'v' } });
        await until(() => doc.querySelector('button')?.textContent === 'Alpha');
        const first = doc.querySelector('button')!;
        first.dispatchEvent(new w.KeyboardEvent('keydown', { bubbles:true, key:'Enter' }));
        await until(() => posted.some(m => m.event === 'studio.select'));
        expect(posted.some(m => m.type === 'bf-call')).toBe(false);
        set({ rows: [...rows].reverse(), __bfStudio: { changes } });
        await until(() => doc.querySelector('button')?.textContent === 'Beta');
        const second = doc.querySelector('button')!;
        expect(doc.querySelectorAll('button')[1]).toBe(first);
        second.click();
        await until(() => posted.some(m => m.type === 'bf-call'));
        expect(posted.find(m => m.type === 'bf-call')).toMatchObject({ name:'select', args:rows[1] });
    } finally { w.close(); }
});

it('projects only mapped arguments and refuses a missing or mistyped field before invoking the broker', async () => {
    const { doc, w, set, posted } = project(published, `
        const {jsx} = require('react/jsx-runtime');
        module.exports.default = ({row}) => jsx('span', { 'data-bf-part': 'action', 'data-bf-row': row, children: 'Go' });
    `);
    const show = (name: string, row: unknown) => set({ row, __bfStudio: {
        changes: { action: { target: name, inputs: { key: { field: 'item.id' }, page: { fixed: 5 } } } },
        contracts: { action: { scalar: false, types: { key: 'string', page: 'number' } } },
    } });
    try {
        show('open', { id: 21 });
        await until(() => !!doc.querySelector('[aria-disabled=true]'));
        const control = doc.querySelector('span')!;
        control.click();
        expect(posted.filter(e => e.type === 'bf-call')).toHaveLength(0);
        show('open', { id: 'value', omitted: 'private' });
        await until(() => !doc.querySelector('[aria-disabled=true]'));
        expect(control.isConnected).toBe(false); // a different record has its own identity
        doc.querySelector('span')!.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        await until(() => posted.some(m => m.type === 'bf-call'));
        const calls = posted.filter(m => m.type === 'bf-call');
        expect(calls).toHaveLength(1);
        expect(calls[0]).toMatchObject({ name: 'open', op: 'navigate' });
        expect(calls[0].args).toEqual({ key: 'value', page: 5 });
    } finally { w.close(); }
});

it('edits one nested copy without exposing Studio markers to the child or modifying the second copy', async () => {
    const { doc, w, set, posted } = project(editor, `
        const { jsx, jsxs } = require('react/jsx-runtime');
        function Badge(props) {
            if ('data-bf-use' in props) throw new Error('marker leaked');
            return jsx('button', { 'data-bf-part': 'action', children: 'Review' });
        }
        function Group() { return jsx(Badge, { 'data-bf-use': 'child' }); }
        module.exports.default = () => jsxs('section', { 'data-bf-part': 'main', children: [
            jsx(Group, { 'data-bf-use': 'one' }), jsx(Group, { 'data-bf-use': 'two' }),
        ]});
    `);
    const changes = { one_child_action: { text: 'Open' } };
    const sites = { one_child_action: 'one_child_action', two_child_action: 'two_child_action' };
    try {
        set({ __bfStudio: { editing: true, changes, sites } });
        await until(() => doc.querySelectorAll('button').length === 2);
        expect([...doc.querySelectorAll('button')].map(b => b.textContent)).toEqual(['Open', 'Review']);
        doc.querySelectorAll('button')[1].click();
        await until(() => posted.some(m => m.event === 'studio.select'));
        expect(posted.find(m => m.event === 'studio.select')?.value).toMatchObject({ part: 'two_child_action' });
    } finally { w.close(); }
});
