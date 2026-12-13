// @vitest-environment node
/**
 * The frame runtime of code components, built (vite.appCodeRuntime.mjs) and run in jsdom with a
 * component bundle as the server's build hands it over (CommonJS, its imports as require calls),
 * cut to one component the way the host does (appCodeFrame.instanceModule).
 */
import { describe, expect, it } from 'vitest';
import runtime from 'virtual:app-code-runtime';
import { instanceModule } from '@/components/admin/Studio/AppStudio/runtime/components/codeComponent/appCodeFrame';
import { runFrame, until } from '@/marketing/reactBlock/runtime/frameTestkit';

const BIG_TABLE = `
var jsx = require('react/jsx-runtime');
var ui = require('@beeflow/ui');
var app = require('@beeflow/app');
function BigTable(props) {
  var rows = [];
  for (var i = 0; i < props.count; i += 1) rows.push({ id: 'r' + i, name: 'Row ' + i });
  var accent = app.useTheme().primary ? 'themed' : 'plain';
  return jsx.jsx('section', { 'data-theme': accent, children: jsx.jsx(ui.VirtualTable, { rows: rows, columns: [{ key: 'name', label: 'Name' }], height: 320 }) });
}
module.exports.BigTable = BigTable;
module.exports.Other = function () { return null; };
`;

describe('app code runtime (built bundle in jsdom)', () => {
    it('is a self-contained IIFE: no CDN, no import, no development build', () => {
        expect(runtime.startsWith('(function')).toBe(true);
        expect(runtime).not.toMatch(/esm\.sh|unpkg|jsdelivr/);
        expect(runtime).not.toMatch(/<\/script/i);
    });

    it('draws a table of 10,000 rows from @beeflow/ui with only the visible rows in the document', async () => {
        const { dom, posted } = runFrame({ runtime, compiled: instanceModule(BIG_TABLE, 'BigTable'), props: { count: 10_000 } });
        const doc = dom.window.document;
        await until(() => doc.querySelector('[data-bf-ui-rows]') !== null);
        expect(doc.querySelector('[data-bf-ui-rows]')?.getAttribute('data-bf-ui-rows')).toBe('10000');
        const drawn = doc.querySelectorAll('.bf-ui-table__row').length;
        expect(drawn).toBeLessThan(100);
        expect(posted.some((m) => m.type === 'bf-react-error')).toBe(false);
    });

    it('refuses a module the frame does not provide, with a sentence naming it', async () => {
        const compiled = instanceModule("require('lodash'); module.exports.X = function () { return null; };", 'X');
        const { posted } = runFrame({ runtime, compiled, props: {} });
        await until(() => posted.some((m) => m.type === 'bf-react-error'));
        expect(posted.find((m) => m.type === 'bf-react-error')?.message).toContain('"lodash" is not available to a code component');
    });
});

it('renders all operational views inside the sealed frame from local modules', async () => {
    const source = `
        var jsx = require('react/jsx-runtime');
        var ui = require('@beeflow/ui');
        module.exports.Desk = function () {
            return jsx.jsxs('div', { children: [
                jsx.jsx(ui.WorkQueue, { items: [{ id: 'a', title: 'Inspect' }] }),
                jsx.jsx(ui.ResourcePlanner, { resources: [{ id: 'r', name: 'Team' }], bookings: [] }),
                jsx.jsx(ui.EstimateSheet, { lines: [{ id: 'm', title: 'Cable', unitCost: 1, quantity: 2 }] })
            ] });
        };`;
    const { dom, posted } = runFrame({ runtime, compiled: instanceModule(source, 'Desk'), props: {} });
    const doc = dom.window.document;
    await until(() => doc.querySelectorAll('section.bfo').length === 3);
    for (const label of ['Inspect', 'Team', 'Cable']) expect(doc.body.textContent).toContain(label);
    expect(doc.querySelectorAll('#bf-operation-styles')).toHaveLength(1);
    expect(posted.some(m => m.type === 'bf-react-error')).toBe(false);
});

it('sends a prop event through the instance broker and gives the component its declared result', async () => {
    const source = `
        var jsx = require('react/jsx-runtime');
        var react = require('react');
        var app = require('@beeflow/app');
        module.exports.Review = function (props) {
            var state = react.useState('Draft');
            return jsx.jsx('button', { children: state[0], onClick: async function () {
                if (props.emit !== app.emit) throw new Error('inconsistent event paths');
                var answer = await props.emit('review', { id: 'a' });
                if (answer.ok) state[1](answer.result.title);
            } });
        };`;
    const { dom, posted } = runFrame({ runtime, compiled: instanceModule(source, 'Review'), props: {}, policy: 'sealed' });
    const w = dom.window;
    const send = (data: unknown) => w.dispatchEvent(new w.MessageEvent('message', { source: w, data }));
    send({ type: 'bf-react-props', props: {} });
    await until(() => !!w.document.querySelector('button'));
    w.document.querySelector('button')!.click();
    await until(() => posted.some(m => m.type === 'bf-call'));
    expect(posted.filter(m => m.type === 'bf-call')).toMatchObject([{ id: 1, op: 'emit', name: 'review', args: { id: 'a' } }]);
    send({ type: 'bf-reply', id: 1, ok: true, value: { ok: true, result: { title: 'Reviewed' } } });
    await until(() => w.document.querySelector('button')?.textContent === 'Reviewed');
    expect(posted.some(m => m.type === 'bf-react-event')).toBe(false);
});
