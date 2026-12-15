import { useRef, useState } from 'react';
import type { PendingRow, ToolInputFormProps } from '../ToolInputForm.types';
import { isEmptyBinding } from '../partitionInputs';
import { freeFieldName, reservedFieldNames } from './fieldNames';

type Draft = PendingRow & { invalid?: boolean };

/** Empty rows live here until the user has provided both a name and a
 * value. The name's blur and its containing row's blur are the SAME event.
 * Read the latest edit synchronously, before React's next render.
 */
export function usePendingInputs(inputs: Record<string, unknown>, schema: string[], onChange: ToolInputFormProps['onChange']) {
    const [pending, setPending] = useState<Draft[]>([]);
    const current = useRef<Draft[]>([]);
    const idRef = useRef(0);
    const names = new Set([...Object.keys(inputs), ...schema, ...pending.map(p => p.key)]);

    const write = (rows: Draft[]) => {
        current.current = rows;
        setPending(rows);
    };
    const addPending = () => {
        const rows = current.current;
        const key = freeFieldName('field', new Set([...names, ...rows.map(row => row.key)]));
        write([...rows, { id: ++idRef.current, key, binding: { kind: 'literal', value: '' } }]);
    };
    const updatePending = (id: number, patch: Partial<Draft>) =>
        write(current.current.map(row => row.id === id ? { ...row, ...patch } : row));
    const removePending = (id: number) => write(current.current.filter(row => row.id !== id));
    const commitPending = (id: number) => {
        const row = current.current.find(r => r.id === id);
        if (!row || row.invalid || !row.key || reservedFieldNames.has(row.key) || isEmptyBinding(row.binding)) return;
        const others = current.current.filter(r => r.id !== id).map(r => r.key);
        const key = freeFieldName(row.key, new Set([...Object.keys(inputs), ...schema, ...others]));
        onChange?.({ ...inputs, [key]: row.binding });
        removePending(id);
    };
    return { names, pending, addPending, updatePending, removePending, commitPending };
}
