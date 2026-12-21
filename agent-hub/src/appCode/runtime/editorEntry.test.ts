// @vitest-environment node
import { expect, it } from 'vitest';
import runtime from 'virtual:app-code-editor-runtime';
import published from 'virtual:app-code-runtime';
import { runFrame, until } from '@/marketing/reactBlock/runtime/frameTestkit';

const component = (caption: string, extra = false) => `
    const React = require('react');
    const {jsx, jsxs} = require('react/jsx-runtime');
    function Field() {
        const [current, set] = React.useState('Draft');
        ${extra ? 'React.useState(0);' : ''}
        return jsxs('section', {'data-bf-part':'outer', children:[
            jsx('h2', {'data-bf-part':'heading', children:${JSON.stringify(caption)}}),
            jsx('input', {'data-bf-part':'input', value:current, onChange:e => set(e.target.value)}),
            jsx('button', {'data-bf-part':'button', onClick:() => set('Chosen'), children:current})
        ]});
    }
    globalThis.__bfComponentFamily?.(Field, "uniqueField", "${extra ? 'useState|useState' : 'useState'}");
    module.exports = { default: Field };
`;

function project(editor = true) {
    const { dom, posted } = runFrame({ runtime: editor ? runtime : published, compiled: component('Sample'), policy: 'sealed', props: {} });
    const w = dom.window;
    const doc = w.document;
    const send = (data: unknown, parent = true) => w.dispatchEvent(new w.MessageEvent('message', { source: parent ? w.parent : null, data }));
    const props = (editing = false, changes = {}) => send({ type: 'bf-react-props', props: {
        __bfStudio: { instance: 'here', version: 'v1', editing, changes, css: '.field {display: flex}' },
    } });
    const replace = (caption: string, extra = false, force = false) => send({ type: 'bf-project-update', compiled: component(caption, extra), force });
    return { doc, w, posted, send, props, replace };
}

it('acknowledges each editor update by attempt even before a first draw', async () => {
    const { doc, w, posted, send, props } = project();
    const update = { type: 'bf-project-update', compiled: component('First visible revision'), attempt: 4 };
    send(update);
    await until(() => posted.some(m => m.event === 'studio.refresh'));
    expect(posted.find(m => m.event === 'studio.refresh')?.value).toEqual({ attempt: 4, state: 'applied' });
    props();
    await until(() => doc.querySelector('h2')?.textContent === 'First visible revision');
    send({ ...update, attempt: 5, compiled: component('Next') });
    await until(() => doc.querySelector('h2')?.textContent === 'Next');
    await until(() => posted.filter(m => m.event === 'studio.refresh').length === 2);
    expect(posted.filter(m => m.event === 'studio.refresh').at(-1)?.value).toEqual({ attempt: 5, state: 'applied' });
    w.close();
});

it('selects an editable child without running it and updates the actual DOM in place', async () => {
    const { doc, w, props, posted } = project();
    props(true);
    await until(() => !!doc.querySelector('button'));
    const button = doc.querySelector('button')!;
    button.click();
    await until(() => posted.some(m => m.event === 'studio.select'));
    expect(posted.find(m => m.event === 'studio.select')?.value).toEqual({ instance: 'here', part: 'button', version: 'v1' });
    expect(button.textContent).toBe('Draft');
    props(false, { heading: { text: 'Renamed' }, outer: { padding: 18 }, extra: { parent: 'outer', tag: 'p', text: 'Added', order: -1 } });
    await until(() => doc.querySelector('h2')?.textContent === 'Renamed');
    expect(doc.querySelector('section')?.style.padding).toBe('18px');
    expect(doc.querySelector('section')?.firstElementChild?.textContent).toBe('Added');
    expect(doc.querySelector('button')).toBe(button);
    button.click();
    await until(() => button.textContent === 'Chosen');
    w.close();
});

it('preserves React state, selection and focus on refresh, and asks before dropping incompatible input', async () => {
    const { doc, w, props, replace, posted, send } = project();
    props();
    await until(() => !!doc.querySelector('button'));
    doc.querySelector('button')!.click();
    const input = doc.querySelector('input')!;
    await until(() => input.value === 'Chosen');
    input.focus();
    input.setSelectionRange(1, 3);
    input.dispatchEvent(new w.Event('input', { bubbles: true }));
    send({ type: 'bf-project-update', compiled: component('Wrong sender') }, false);
    expect(doc.querySelector('h2')?.textContent).toBe('Sample');
    replace('Next');
    await until(() => doc.querySelector('h2')?.textContent === 'Next');
    expect(doc.querySelector('input')).toBe(input);
    expect(doc.activeElement).toBe(input);
    expect([input.value, input.selectionStart, input.selectionEnd]).toEqual(['Chosen', 1, 3]);
    replace('Third', true);
    await until(() => posted.some(m => m.event === 'studio.refresh' && (m.value as { state: string }).state === 'pending'));
    expect(doc.querySelector('h2')?.textContent).toBe('Next');
    expect(input.value).toBe('Chosen');
    replace('Third', true, true);
    await until(() => doc.querySelector('h2')?.textContent === 'Third');
    expect(doc.querySelector('input')?.value).toBe('Draft');
    w.close();
});

it('ships the viewer without an update listener and keeps the original module', async () => {
    const { doc, w, props, replace } = project(false);
    props();
    await until(() => !!doc.querySelector('button'));
    replace('Changed', true, true);
    props(false, { button: { text: 'Finish' } });
    await until(() => doc.querySelector('button')?.textContent === 'Finish');
    expect(doc.querySelector('h2')?.textContent).toBe('Sample');
    w.close();
});

it('restores a working screen after a module or render failure, and accepts a later repair', async () => {
    const { doc, w, posted, props, send, replace } = project();
    const messages = () => posted.filter(m => m.event === 'studio.refresh').map(m => (m.value as { state: string }).state);
    try {
        props();
        await until(() => !!doc.querySelector('input'));
        replace('Checked');
        await until(() => messages().includes('applied'));
        expect(doc.querySelector('h2')?.textContent).toBe('Checked');
        send({ type: 'bf-project-update', compiled: 'throw new Error("module failed")' });
        await until(() => messages().at(-1) === 'failed');
        props(false, { heading: { removed: true } });
        expect(doc.querySelector('h2')?.textContent).toBe('Checked');
        const broken = component('Broken').replace('function Field() {', 'function Field() { throw new Error("bad draw");');
        send({ type: 'bf-project-update', compiled: broken });
        await until(() => messages().filter(state => state === 'failed').length === 2);
        await until(() => doc.querySelector('h2')?.textContent === 'Checked');
        expect(messages()).toEqual(['applied', 'failed', 'failed']);
        replace('Repaired');
        await until(() => doc.querySelector('h2')?.textContent === 'Repaired');
        await until(() => messages().at(-1) === 'applied');
    } finally { w.close(); }
});

it('ignores settings for an incompatible replacement until the user applies it', async () => {
    const { doc, w, props, replace, posted } = project();
    try {
        props();
        await until(() => !!doc.querySelector('input'));
        const input = doc.querySelector('input')!;
        input.dispatchEvent(new w.Event('input', { bubbles: true }));
        replace('Changed', true);
        props(false, { input: { removed: true } });
        await until(() => posted.some(m => (m.value as { state?: string })?.state === 'pending'));
        expect(doc.querySelector('input')).toBe(input);
        replace('Changed', true, true);
        props(false, { input: { removed: true } });
        await until(() => doc.querySelector('h2')?.textContent === 'Changed');
        expect(doc.querySelector('input')).toBeNull();
    } finally { w.close(); }
});
