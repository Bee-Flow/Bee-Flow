/**
 * The organisation setting "rich visuals in chat": may the AI draw a visual of its own (HTML and CSS in a sandboxed
 * frame, `show_visual`, ./a2uiVisual.mts), and may an MCP server show its own app in the chat (MCP Apps,
 * ./mcpAppHost.mts)?
 *
 * Off by default: a frame holds markup the AI or a third-party server wrote, so an admin of the organisation decides
 * (routes/orgRichVisuals.mts). The frame can reach no other host either way (agent-hub/src/components/chat/visual/).
 *
 *   - stored under `org_rich_visuals_<orgId>` in configStore;
 *   - a missing or malformed row reads as OFF, and so does a failed read;
 *   - memoised for CACHE_TTL_MS per organisation (every chat turn asks); a save drops the memo.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export type ConfigStore = {
    getConfig: (key: string) => Promise<unknown>;
    setConfig: (key: string, value: unknown) => Promise<unknown>;
};

const configStore = (): ConfigStore => nodeRequire('../../stores/configStore') as ConfigStore;
const log = nodeRequire('../../telemetry/log') as { warn: (msg: string) => void };
const { RICH_VISUALS_CONFIG_KEY_PREFIX } = nodeRequire('../../stores/lib/orgConfigKeyPrefixes') as { RICH_VISUALS_CONFIG_KEY_PREFIX: string };

export const CONFIG_KEY_PREFIX: string = RICH_VISUALS_CONFIG_KEY_PREFIX;
const CACHE_TTL_MS = 30_000;

export interface RichVisualsSetting {
    /** The AI may draw HTML visuals, and MCP servers may show their apps, in this organisation's chats. */
    enabled: boolean;
    /** Saved at least once (a screen can tell "never chosen" from "switched off"). */
    configured: boolean;
}

const NEVER_CHOSEN: Readonly<RichVisualsSetting> = Object.freeze({ enabled: false, configured: false });
const memo = new Map<string, { at: number; value: RichVisualsSetting }>();

export function richVisualsConfigKey(orgId: string): string {
    return `${CONFIG_KEY_PREFIX}${orgId}`;
}

/** A stored row (or nothing) as the setting: only a literal `enabled: true` switches it on. */
export function normalizeRichVisuals(stored: unknown): RichVisualsSetting {
    const on = !!stored && typeof stored === 'object' && (stored as { enabled?: unknown }).enabled === true;
    return { enabled: on, configured: stored !== null && stored !== undefined };
}

/** The stored row, read fresh (throws when the store does): what the settings screen shows. */
export async function readRichVisuals(orgId: string, store: Pick<ConfigStore, 'getConfig'> = configStore()): Promise<RichVisualsSetting> {
    return normalizeRichVisuals(await store.getConfig(richVisualsConfigKey(orgId)));
}

/** Whether a chat turn of this organisation may offer rich visuals. Never throws: no org or a failed read is OFF. */
export async function richVisualsEnabled(orgId: string | null | undefined, store?: Pick<ConfigStore, 'getConfig'>): Promise<boolean> {
    if (!orgId) return false;
    const cached = memo.get(orgId);
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.value.enabled;
    let value: RichVisualsSetting = NEVER_CHOSEN;
    try {
        value = await readRichVisuals(orgId, store);
    } catch (err) {
        log.warn(`[RichVisuals] setting of org ${orgId} unreadable, treated as off: ${(err as Error).message}`);
    }
    memo.set(orgId, { at: Date.now(), value });
    return value.enabled;
}

/** Save the switch (the caller checked that the person is an admin of the organisation). */
export async function saveRichVisuals(orgId: string, enabled: boolean, updatedBy: string | null, store: Pick<ConfigStore, 'setConfig'> = configStore()): Promise<RichVisualsSetting> {
    await store.setConfig(richVisualsConfigKey(orgId), { enabled, updatedAt: new Date().toISOString(), updatedBy });
    memo.delete(orgId);
    return { enabled, configured: true };
}

/** Forget the memo (tests, and a save from elsewhere). */
export function forgetRichVisuals(orgId?: string): void {
    if (orgId) memo.delete(orgId); else memo.clear();
}
