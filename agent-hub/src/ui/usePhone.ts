import { useSyncExternalStore } from 'react';

/** Below the `sm` breakpoint: a phone, where drawers and sheets fill the screen. */
const PHONE = '(max-width: 639.98px)';
const phoneQuery = () => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(PHONE) : null);
const subscribe = (on: () => void) => {
    const query = phoneQuery();
    query?.addEventListener?.('change', on);
    return () => query?.removeEventListener?.('change', on);
};

/** Whether the window is phone-wide; follows a resize. */
export const usePhone = (): boolean => useSyncExternalStore(subscribe, () => phoneQuery()?.matches ?? false, () => false);
