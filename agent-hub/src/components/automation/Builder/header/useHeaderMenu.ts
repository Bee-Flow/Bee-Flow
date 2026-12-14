import { useCallback, useRef, useState } from 'react';

/** AnchoredMenu owns focus and dismissal, including in a narrow editor. */
export default function useHeaderMenu() {
    const [open, setOpen] = useState(false);
    const anchorRef = useRef<HTMLButtonElement>(null);
    const close = useCallback(() => setOpen(false), []);
    return { open, setOpen, anchorRef, close };
}
