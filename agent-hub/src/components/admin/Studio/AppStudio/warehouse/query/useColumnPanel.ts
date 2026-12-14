/**
 * The state of the column panel of the query editor: whether it is open, the name and the words a
 * person gave, and the result they typed per row. The typed results belong to the step whose rows are
 * shown: another step shows none of them.
 */
import { useState } from 'react';

export interface ColumnPanel {
    open: boolean;
    name: string;
    description: string;
    /** The results typed for the rows of the chosen step. */
    wanted: Record<number, string>;
    show: () => void;
    hide: () => void;
    setName: (name: string) => void;
    setDescription: (text: string) => void;
    setWanted: (row: number, text: string) => void;
}

export function useColumnPanel(step: number): ColumnPanel {
    const [open, setOpen] = useState(false);
    const [name, setName] = useState('');
    const [description, setDescription] = useState('');
    const [typed, setTyped] = useState<{ step: number; rows: Record<number, string> }>({ step, rows: {} });
    // What was typed belongs to the rows of one step: another step shows none of it.
    const wanted = typed.step === step ? typed.rows : {};
    return {
        open, name, description, wanted,
        show: () => setOpen(true),
        hide: () => setOpen(false),
        setName, setDescription,
        setWanted: (row, text) => setTyped({ step, rows: { ...wanted, [row]: text } }),
    };
}
