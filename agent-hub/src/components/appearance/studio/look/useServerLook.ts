import { useCallback, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTheme } from '@/components/appearance/ThemeContext';
import { apiJson } from '@/api/typedRequest';
import { olderLookOf, standardLook } from './olderLook';
import type { OlderLook, StandardMode, StoredLook } from './olderLook';

/**
 * The server's default look for Admin → Appearance → Look: the stored default (GET /api/branding/admin, the
 * raw default, never the admin's own merged theme), whether it is an older look, and the writes the page makes.
 *
 *   - `patch` sends one setting (PUT /api/branding/admin merges it into what is stored, so nothing else moves);
 *   - `replaceWithStandard` writes a clean default (olderLook.standardLook) and removes an uploaded wallpaper.
 *
 * Every write goes through the theme provider (setAdminDefault, deleteWallpaper), which then reloads the
 * admin's own theme, and reads the stored default again. A write throws; the page says so.
 */
export function useServerLook() {
    const theme = useTheme();
    const [saving, setSaving] = useState(false);
    const query = useQuery<StoredLook>({
        queryKey: ['branding', 'admin'],
        staleTime: 0,
        retry: false,
        queryFn: () => apiJson<'GET /api/branding/admin', StoredLook>('GET /api/branding/admin'),
    });
    const stored = query.data ?? null;
    const { refetch } = query;

    const write = useCallback(async (run: () => Promise<unknown>) => {
        setSaving(true);
        try {
            await run();
        } finally {
            // Read back what is stored, also after a failure (a wallpaper removal may have failed after the theme was written).
            await refetch();
            setSaving(false);
        }
    }, [refetch]);

    const patch = useCallback((change: StoredLook) => write(() => theme.setAdminDefault(change)), [write, theme]);

    const replaceWithStandard = useCallback((preset: StandardMode) => write(async () => {
        await theme.setAdminDefault(standardLook(preset, stored?.palette || 'standard'));
        if (stored?.wallpaperUrl) await theme.deleteWallpaper();
    }), [write, theme, stored?.palette, stored?.wallpaperUrl]);

    const older: OlderLook | null = stored ? olderLookOf(stored) : null;
    return {
        stored,
        loading: query.isPending,
        failed: query.isError,
        retry: refetch,
        older,
        saving,
        patch,
        replaceWithStandard,
    };
}
