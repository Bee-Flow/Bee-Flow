import { useId, useState } from 'react';
import type { KeyboardEvent } from 'react';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';

/** The ribbon and a positioned add share keyboard behaviour and result ids. */
export function useStepSearch<T extends { disabled?: boolean }>(
    query: string, results: T[], onSelect: (item: T) => void,
) {
    const listId = useId();
    const [index, setIndex] = useState(0);
    useAdjustOnChange([query], () => setIndex(0));
    const active = Math.max(0, Math.min(index, results.length - 1));
    const optionId = (i: number) => `${listId}-${i}`;
    const pick = (item: T | undefined) => {
        if (item && !item.disabled) onSelect(item);
    };
    const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
        if (e.nativeEvent.isComposing || !query.trim()) return;
        if (e.key === 'Enter') {
            e.preventDefault();
            pick(results[active]);
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const next = Math.max(0, Math.min(active + (e.key === 'ArrowDown' ? 1 : -1), results.length - 1));
            setIndex(next);
            e.currentTarget.ownerDocument.getElementById(optionId(next))?.scrollIntoView?.({ block: 'nearest' });
        }
    };
    return {
        listId, active, setActive: setIndex, pick, onKeyDown, optionId,
        activeId: results[active] ? optionId(active) : undefined,
    };
}
