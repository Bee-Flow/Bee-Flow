// The objects a new version of a file changed, outlined in the file panel for about two seconds.
import { useEffect, useState } from 'react';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';
import type { FileVersion } from './fileVersions';

export const FLASH_MS = 2000;
export const NO_REFS: readonly string[] = [];

/**
 * The refs a newer version changed, outlined for a moment after it arrives: while the panel shows the
 * file, or when the panel opened by itself on that version (`arrived`). The moment starts once the
 * page and its objects are on screen (`visibleMap`: the hit map of a page that is shown), so a slow
 * preview does not use it up unseen.
 */
export default function useChangeFlash(shown: FileVersion | null, file: { arrived?: number } | null, visibleMap: unknown): readonly string[] {
    const arrived = file?.arrived ?? null;
    const visible = !!visibleMap;
    const justArrived = (v: FileVersion | null) => (v && arrived !== null && v.version === arrived && v.changed.length ? [...v.changed] : NO_REFS);
    const [flash, setFlash] = useState<readonly string[]>(() => justArrived(shown));
    const version = shown ? shown.version : null;
    useAdjustOnChange([version, arrived], ([before, arrivedBefore]) => {
        if (typeof before === 'number' && shown && shown.version > before && shown.changed.length) setFlash([...shown.changed]);
        else if (arrived !== arrivedBefore) setFlash(justArrived(shown));
    });
    useEffect(() => {
        if (!flash.length || !visible) return undefined;
        const timer = setTimeout(() => setFlash(NO_REFS), FLASH_MS);
        return () => clearTimeout(timer);
    }, [flash, visible]);
    return flash;
}
