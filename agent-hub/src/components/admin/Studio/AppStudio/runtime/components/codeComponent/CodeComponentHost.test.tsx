import { act, render, renderHook, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { screenApp } from '@/test/appScreenRender';
import { testQueryClient, withQueryClient } from '@/test/queryWrapper';
import AppRenderer from '../../AppRenderer';
import { DataProvider } from '../../DataContext';
import { valuesWithDefaults } from './appCodeFrame';
import { useDrawErrors } from '../../code/drawErrors';

const BUNDLE = `sha256:${'a'.repeat(64)}`;
const node = (props: Record<string, unknown> = {}) => ({
    id: 'cmp_code00001', type: 'code_component', visible: true, style: { span: 12 },
    props: { component: 'OrderTable', values: { title: { kind: 'static', value: 'Orders' } }, events: {}, ...props },
});

/** One code component instance on a screen of an app whose definition pins `code`. */
function draw(instance: Record<string, unknown>, code: Record<string, unknown> | null, mode: 'run' | 'edit') {
    const client = testQueryClient();
    client.setQueryData(['app-code-runtime'], 'void 0;');
    client.setQueryData(['app-code-artifact', 'app_1', BUNDLE], 'module.exports.OrderTable = function () { return null; };');
    const definition = { ...screenApp([instance]), ...(code ? { code } : {}) };
    return render(withQueryClient(<DataProvider appId="app_1"><AppRenderer definition={definition} screenId="scr_case" mode={mode} /></DataProvider>, client));
}

const PIN = { tree: 'sha256:t', build: 'sha256:b', schema: 'sha256:s', bundle: BUNDLE };

describe('valuesWithDefaults', () => {
    const decls = { OrderTable: { props: { title: { type: 'string', default: 'Orders' }, tone: { type: 'enum', values: ['a', 'b'], default: 'a' }, rows: { type: 'binding' } } } };

    it('a prop the instance leaves out gets its declared default as a fixed value', () => {
        expect(valuesWithDefaults(decls, 'OrderTable', { tone: { kind: 'static', value: 'b' } })).toEqual({
            title: { kind: 'static', value: 'Orders' },
            tone: { kind: 'static', value: 'b' },
        });
    });

    it('an unknown component or no declarations: the instance values as they are', () => {
        expect(valuesWithDefaults(decls, 'Other', { x: 1 })).toEqual({ x: 1 });
        expect(valuesWithDefaults(null, 'OrderTable', undefined)).toEqual({});
    });
});

describe('CodeComponentHost', () => {
    it('draws a pinned instance in a sealed frame', () => {
        const { container } = draw(node(), PIN, 'run');
        expect(container.querySelector('[data-app-code-component="drawn"]')).not.toBeNull();
        const frame = container.querySelector('iframe');
        expect(frame?.getAttribute('sandbox')).toBe('allow-scripts');
        expect(frame?.getAttribute('srcdoc') || '').not.toContain('Orders');
    });

    it('an instance turned off draws nothing, in the editor too', () => {
        for (const mode of ['run', 'edit'] as const) {
            const { container, unmount } = draw(node({ enabled: false }), PIN, mode);
            expect(container.querySelector('[data-app-code-component]')).toBeNull();
            expect(container.querySelector('iframe')).toBeNull();
            unmount();
        }
    });

    it('without a green build or with code components off: a notice in the editor, nothing for a viewer', () => {
        const cases = [[{ tree: 'sha256:t', schema: 'sha256:s' }, 'not-built'], [{ off: 'Code components are off here.' }, 'off']] as const;
        for (const [code, status] of cases) {
            const edit = draw(node(), code, 'edit');
            expect(edit.container.querySelector(`[data-app-code-component="${status}"]`)).not.toBeNull();
            edit.unmount();
            const run = draw(node(), code, 'run');
            expect(run.container.querySelector('[data-app-code-component]')).toBeNull();
            run.unmount();
        }
    });

    it('a component that fails to draw: one sentence with its message for the maker, never the stack, taken back on the next draw; any other frame error is no failed draw', () => {
        const { container } = draw(node(), PIN, 'edit');
        const frame = container.querySelector('iframe') as HTMLIFrameElement;
        expect(frame.getAttribute('srcdoc') || '').not.toContain('&quot;mode&quot;:&quot;editor&quot;');
        const errors = renderHook(() => useDrawErrors('app_1'));
        const fromFrame = (data: unknown) => act(() => { window.dispatchEvent(new MessageEvent('message', { data, source: frame.contentWindow })); });
        fromFrame({ type: 'bf-react-error', message: 'a rejected promise' });
        expect(screen.queryByRole('note')).toBeNull();
        fromFrame({ type: 'bf-react-render-failed', message: 'broken while drawing' });
        expect(screen.getByRole('note')).toHaveTextContent('This code component could not be drawn: broken while drawing');
        expect(errors.result.current).toEqual({ OrderTable: 'broken while drawing' });
        fromFrame({ type: 'bf-react-drawn' });
        expect(screen.queryByRole('note')).toBeNull();
        expect(errors.result.current).toEqual({});
    });
});
