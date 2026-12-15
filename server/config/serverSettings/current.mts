/**
 * Synchronous readers get an in-memory overlay. Nothing here opens a connection,
 * changes process.env or affects an explicitly supplied environment (tests, imports).
 * The store supplies a verified snapshot before the app loads its first router.
 */
import type { Setting } from './spec.mts';

export interface Snapshot {
    revision: number;
    values: Record<string, number>;
}

const empty: Snapshot = { revision: 0, values: {} };
let saved = empty;
let atStartup = empty;
type Active = { value: number; raw: string };
let active = new Map<string, Active>();

export function install(settings: ReadonlyMap<string, Setting>, next: Snapshot, boot = false): void {
    // A slow read on this replica can complete after a newer PATCH.
    if (!boot && next.revision <= saved.revision) return;
    if (boot) atStartup = next;
    saved = next;
    const updated = new Map<string, Active>();
    for (const { name, restart, options } of settings.values()) {
        const value = (restart ? atStartup : saved).values[name];
        if (value !== undefined) updated.set(name, { value, raw: options?.[value] ?? String(value) });
    }
    active = updated;
}

export function savedSettings(): Snapshot {
    return saved;
}

export function activeOverride(name: string): number | undefined {
    return active.get(name)?.value;
}

export function settingValue(name: string, env: Record<string, string | undefined> = process.env): string | undefined {
    if (env !== process.env) return env[name];
    return active.get(name)?.raw ?? env[name];
}
