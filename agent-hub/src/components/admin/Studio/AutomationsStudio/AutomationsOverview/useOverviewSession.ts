import { useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';

interface Position {
    top: number;
    left: number;
    lanes: Map<string, number>;
    id?: string;
    action?: string;
}

/** Keep transient filters and position for a trip to the editor. They expire
 * with the Studio section, unlike the user's preferred layout and sort. */
export function useOverviewSession() {
    const [state, setState] = useState('all');
    const [trigger, setTrigger] = useState('all');
    const [folder, setFolder] = useState('all');
    const [access, setAccess] = useState('all');
    const [page, setPage] = useState({ index: 0, key: '' });
    const [groupSizes, setGroupSizes] = useState<ReadonlyMap<string, number>>(() => new Map());
    const batches = { sizes: groupSizes, expand: (id: string, count: number) => {
        setGroupSizes(previous => new Map(previous).set(id, count));
    } };
    const position = useRef<Position | null>(null);
    return { state, setState, trigger, setTrigger, folder, setFolder, access, setAccess, page, setPage, batches, position };
}

export type OverviewSession = ReturnType<typeof useOverviewSession>;

/** The list and gallery have one scroller. The board scrolls horizontally
 * and each lane has an independent vertical offset. Keep only scalar data,
 * never references to an unmounted tree, and match by id after a re-sort. */
function capture(root: HTMLElement): Position {
    const lanes = new Map<string, number>();
    for (const lane of root.querySelectorAll<HTMLElement>('[data-lane-scroll]')) {
        lanes.set(lane.dataset.laneScroll ?? '', lane.scrollTop);
    }
    const active = document.activeElement;
    const target = active instanceof HTMLElement && root.contains(active) ? active : null;
    return {
        top: root.scrollTop,
        left: root.querySelector<HTMLElement>('[data-board-scroll]')?.scrollLeft ?? 0,
        lanes,
        id: target?.closest<HTMLElement>('[data-automation-id]')?.dataset.automationId,
        action: target?.dataset.overviewAction,
    };
}

function restore(root: HTMLElement, saved: Position) {
    root.scrollTop = saved.top;
    const board = root.querySelector<HTMLElement>('[data-board-scroll]');
    if (board) board.scrollLeft = saved.left;
    for (const lane of root.querySelectorAll<HTMLElement>('[data-lane-scroll]')) {
        lane.scrollTop = saved.lanes.get(lane.dataset.laneScroll ?? '') ?? 0;
    }
    if (!saved.id || !saved.action) return;
    const item = Array.from(root.querySelectorAll<HTMLElement>('[data-automation-id]'))
        .find(el => el.dataset.automationId === saved.id);
    // A row can leave the result set or lose its history action while open.
    const action = item?.querySelector<HTMLElement>(saved.action === 'runs' ? '[data-overview-action="runs"]' : '[data-overview-action="open"]');
    action?.focus({ preventScroll: true });
    action?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}

export function useOverviewPosition(position: RefObject<Position | null>) {
    const body = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        const root = body.current;
        if (!root) return;
        if (position.current) restore(root, position.current);
        return () => { position.current = capture(root); };
    }, [position]);
    return body;
}
