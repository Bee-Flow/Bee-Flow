// A person's own menu (`menuLayout` of /ai/user-settings), the same on every device. `menuPins` is its older form
// (only places of More, directly in the menu): read once for someone who never arranged anything since.
import { apiFetch, apiRequest, type ApiBody } from './typedRequest';

type MenuLayoutBody = NonNullable<ApiBody<'POST /ai/user-settings'>['menuLayout']>;

/** What the server stored (`layout` null: never arranged; `pins` null: nothing kept either), or null when it cannot be read. */
export async function readMenuSettings(): Promise<{ layout: unknown; pins: unknown[] | null } | null> {
    try {
        const res = await apiFetch('GET /ai/user-settings');
        if (!res.ok) return null;
        const { menuLayout, menuPins } = (await res.json()) as { menuLayout?: unknown; menuPins?: unknown };
        return { layout: menuLayout ?? null, pins: Array.isArray(menuPins) ? menuPins : null };
    } catch {
        return null;
    }
}

/** Store the menu; a failed save keeps this browser's copy and is retried with the next change. */
export function saveMenuLayout(layout: MenuLayoutBody): Promise<unknown> {
    return apiRequest('POST /ai/user-settings', { body: { menuLayout: layout } }).catch(() => null);
}
