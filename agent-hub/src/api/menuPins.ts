// The places of More a person keeps in their menu (`menuPins` of /ai/user-settings), the same on every device.
import { apiFetch, apiRequest, type ApiBody } from './typedRequest';

type MenuPins = NonNullable<ApiBody<'POST /ai/user-settings'>['menuPins']>;

/** What the server stored, or null when it has nothing yet or cannot be read. */
export async function readMenuPins(): Promise<unknown[] | null> {
    try {
        const res = await apiFetch('GET /ai/user-settings');
        if (!res.ok) return null;
        const { menuPins } = (await res.json()) as { menuPins?: unknown };
        return Array.isArray(menuPins) ? menuPins : null;
    } catch {
        return null;
    }
}

/** Store the list; a failed save keeps this browser's copy and is retried with the next change. */
export function saveMenuPins(pins: MenuPins): Promise<unknown> {
    return apiRequest('POST /ai/user-settings', { body: { menuPins: pins } }).catch(() => null);
}
