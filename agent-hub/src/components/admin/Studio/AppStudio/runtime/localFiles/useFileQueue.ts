import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { useUiStore } from '../uiState';
import { useRuntime } from '../RuntimeContext';
import type { NodeProps } from '../components/appNode.types';
import { workspace } from './workspace';

export function useFileQueue(node: NodeProps['node']) {
    const ui = useUiStore();
    const runtime = useRuntime();
    const name = node.props?.workspace;
    const queue = useMemo(() => workspace(ui, name), [ui, name]);
    const state = useSyncExternalStore(queue.subscribe, queue.snapshot, queue.snapshot);
    const active = runtime.mode === 'run' && !node.disabled && node.readOnly !== true;

    const { runAction, actionState } = runtime;
    const event = node.onChange;
    useEffect(() => {
        const key = typeof name === 'string' && name ? name : 'files';
        if (!ui.getUiSnapshot().files?.[key]) ui.publishFileSummary(key, queue.snapshot().summary);
    }, [ui, name, queue]);
    const notify = useCallback((action = event) => {
        if (!action || !active || actionState?.[action]?.status === 'running') return;
        const { summary } = queue.snapshot();
        const item = summary.selected ? { ...summary.selected } : undefined;
        void runAction(action, { item, value: summary, formValues: { ...summary } });
    }, [active, actionState, event, queue, runAction]);

    return { queue, state, active, runtime, notify };
}
