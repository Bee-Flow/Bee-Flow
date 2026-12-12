import { act, render, renderHook, screen } from '@testing-library/react';
import { createRef } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { handleBuilderEvent } from '@/hooks/appBuilderStream/events';
import type { AppBuilderEventCtx } from '@/hooks/appBuilderStream/types';
import type { BuilderMessage } from '@/hooks/builderStream';
import { useChromeHandles } from '../editor/shell/useChromeHandles';
import type { SidePane } from '../editor/shell/ShellPanes';
import type { EditorChrome } from './builderPaneModel';
import ReceiptLine from './ReceiptLine';
import { useTurnControls } from './useTurnControls';

// The assistant in the Data area: a turn sends the open tab of the area as `dataView`, so the
// server gives it the data tools of that tab; its answer carries a receipt shown under it.

const RECEIPT = { inputTokens: 812, outputTokens: 56, cachedTokens: 700, toolCalls: 1, ms: 2480 };

describe('the receipt under an answer in the Data area', () => {
    it('the stream event puts it on the answer; junk is no receipt', () => {
        let msg: BuilderMessage = { role: 'assistant', content: 'Revenue sums the invoices.' };
        const ctx = { patchAssistant: (fn: (m: BuilderMessage) => BuilderMessage) => { msg = fn(msg); } } as unknown as AppBuilderEventCtx;
        handleBuilderEvent(ctx, 'receipt', { inputTokens: 'lots' } as never);
        expect(msg.receipt).toBeUndefined();
        handleBuilderEvent(ctx, 'receipt', RECEIPT as never);
        expect(msg.receipt).toEqual(RECEIPT);
    });

    it('shows tokens in and out and the time; the title adds the cache and the tool calls', () => {
        render(<ReceiptLine receipt={RECEIPT} />);
        const line = screen.getByTestId('data-receipt');
        expect(line).toHaveTextContent('812 in · 56 out · 2.5 s');
        expect(line.getAttribute('title')).toMatch(/of which 700 from the cache.*Tool calls: 1/);
    });

    it('shows nothing for an answer without one', () => {
        const { container } = render(<ReceiptLine receipt={undefined} />);
        expect(container).toBeEmptyDOMElement();
    });
});

describe('a turn started while the Data area is open', () => {
    const pane = { open: true, setOpen: vi.fn() } as unknown as SidePane;

    it('sends the open tab as dataView, and none once the area closes', async () => {
        const { result: shell } = renderHook(() => useChromeHandles({
            chatPane: pane, commitTurn: vi.fn(), markSaved: vi.fn(), flush: vi.fn(), adoptServerDefinition: vi.fn(), appId: 'app-1', undo: vi.fn(),
        }));
        const chromeRef = createRef<EditorChrome | null>() as { current: EditorChrome | null };
        chromeRef.current = shell.current.chrome;
        const send = vi.fn();
        const { result } = renderHook(() => useTurnControls({
            busy: false, send, tierForSend: 'auto', modeOptions: {}, autoSend: null, messageCount: 1, pendingPlan: null,
            dispatch: vi.fn(), setStarting: vi.fn(), beginTurn: vi.fn(),
            definitionRef: { current: null }, screenIdRef: { current: 'home' }, chromeRef,
            selectedNodeId: null, selectedNodeIds: new Set<string>(),
        }));

        act(() => shell.current.chrome.reportDataArea('models', 'measures'));
        expect(shell.current.chrome.dataTab).toBe('measures');
        await act(() => result.current.startTurn('What does revenue count?'));
        expect(send.mock.calls[0][1].context).toMatchObject({ screenId: 'home', dataView: 'models' });

        act(() => shell.current.chrome.reportDataArea('tables', 'transform'));
        expect(shell.current.chrome.dataTab).toBe('transform');
        const step = { kind: 'recipeStep', tableId: 'orders', stepIndex: 2, stepKind: 'filter' } as const;
        shell.current.chrome.reportDataFocus(step);
        await act(() => result.current.startTurn('Check the filter'));
        expect(send.mock.calls[1][1].context).toMatchObject({ dataView: 'tables', ...step });
        await act(() => result.current.startTurn('Check the source', { kind: 'source', sourceId: 'source1' }));
        expect(send.mock.calls[2][1].context).not.toHaveProperty('tableId');
        act(() => shell.current.chrome.reportDataArea(null));
        expect(shell.current.chrome.dataTab).toBeNull();
        await act(() => result.current.startTurn('Add a button'));
        expect(send.mock.calls[3][1].context).not.toHaveProperty('dataView');
        expect(send.mock.calls[3][1].context).not.toHaveProperty('tableId');
    });
});
