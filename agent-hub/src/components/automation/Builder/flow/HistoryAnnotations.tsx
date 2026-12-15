import { createContext, useContext, useEffect } from 'react';
import { useNodesInitialized, useReactFlow, useStore } from '@xyflow/react';
import { useFurnitureFit } from './useFurnitureFit';
import { useReducedMotion } from './useReducedMotion';
import { useZoomLod } from './useZoomLod';
import { ArrowRightLeft, Pencil, Plus } from 'lucide-react';

export interface Annotation {
    label: string;
    kind: 'added' | 'changed' | 'moved';
}

const MARKS = {
    added: { Icon: Plus, color: 'text-[var(--success-ink)]' },
    changed: { Icon: Pencil, color: 'text-[var(--warning-ink)]' },
    moved: { Icon: ArrowRightLeft, color: 'text-[var(--text-secondary)]' },
};

/** Version changes are annotations, separate from a step's actual run status. */
interface HistoryView {
    marks?: ReadonlyMap<string, Annotation>;
    selection?: string | null;
}

export const HistoryAnnotations = createContext<HistoryView | null>(null);

export function useHistoryView() {
    return useContext(HistoryAnnotations);
}

export function useAnnotation(nodeId?: string | null) {
    return useHistoryView()?.marks?.get(nodeId ?? '');
}

export function ChangeBadge({ mark }: { mark: Annotation }) {
    const { Icon, color } = MARKS[mark.kind];
    const lod = useZoomLod();
    const scale = { far: 'scale-150', mid: 'scale-125', near: '' }[lod];
    return (
        <span aria-hidden className={`pointer-events-none absolute -top-4 right-2 origin-bottom-right ${scale} flex items-center gap-1 rounded-full bg-[var(--bg-card)] border border-current shadow-sm text-xs font-semibold py-0.5 px-2 ${color}`}>
            <Icon size={12} />{mark.label}
        </span>
    );
}

// Opening a step can shrink the visible diagram by the width of the data
// panel. Centre using the measured viewport and restore the overview on close.
export function HistoryCamera({ selection }: Pick<HistoryView, 'selection'>) {
    const rf = useReactFlow();
    const { fit } = useFurnitureFit();
    const ready = useNodesInitialized();
    const width = useStore(state => state.width);
    const height = useStore(state => state.height);
    const reduced = useReducedMotion();
    useEffect(() => {
        if (!ready || !width || !height) return;
        const duration = reduced ? 0 : 200;
        const node = selection && rf.getNode(selection);
        if (!node) {
            fit({ duration, maxZoom: 1 });
            return;
        }
        const rect = rf.getNodesBounds([node]);
        const zoom = Math.min(1, width / (rect.width + 48), height / (rect.height + 48));
        void rf.setCenter(rect.x + rect.width / 2, rect.y + rect.height / 2, { duration, zoom });
    }, [rf, ready, fit, selection, width, height, reduced]);
    return null;
}
