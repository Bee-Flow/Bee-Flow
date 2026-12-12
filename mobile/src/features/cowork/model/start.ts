import type { CoworkPayload } from './schedule';

type Created = { id: string; setup: { steps: string | null } | null };
type Save = (body: CoworkPayload) => Promise<Created | null>;
type Make = (id: string) => Promise<void>;
export type Started = 'scheduled' | 'testing' | 'held' | 'unknown';

/** Creation and starting a test are separate requests. Never offer to create a second copy if only the test failed. */
export async function startConfirmed(body: CoworkPayload, save: Save, make: Make): Promise<Started> {
    const item = await save(body);
    if (!item?.id) return 'unknown';
    if (!body.setup?.steps) return 'scheduled';
    if (item.setup?.steps !== 'wanted') return 'unknown';
    try {
        await make(item.id);
        return 'testing';
    } catch {
        // A lost response can also mean the background job started. The saved assignment shows its current status.
        return 'held';
    }
}
