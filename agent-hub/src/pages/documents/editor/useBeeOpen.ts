// Whether the "Ask Bee" panel of a page is open: the reader's choice, kept for
// the next page they open.

import { useCallback, useState } from 'react';
import scopedStorage from '@/utils/scopedStorage';

const STORAGE_ID = 'documentBeeOpen';

export default function useBeeOpen() {
    const [open, setOpen] = useState(() => scopedStorage.getItem(STORAGE_ID) === '1');
    const show = useCallback((next: boolean) => {
        setOpen(next);
        scopedStorage.setItem(STORAGE_ID, next ? '1' : '0');
    }, []);
    return { open, show, close: useCallback(() => show(false), [show]), toggle: useCallback(() => show(!open), [show, open]) };
}
