/**
 * One deployment-wide record. The config store's advisory lock and a revision
 * check make a batch atomic even when two admins save on different replicas.
 * Never pass a request key on to a store or enumerate the process environment.
 */
import { createRequire } from 'node:module';
import { settings } from '../config/serverSettings/catalog.mts';
import { accepts, type Setting } from '../config/serverSettings/spec.mts';
import { activeOverride, install, savedSettings, type Snapshot } from '../config/serverSettings/current.mts';

const nodeRequire = createRequire(import.meta.url);
const { badRequest, conflict } = nodeRequire('../shared/httpErrors') as typeof import('../shared/httpErrors.js');
const KEY = 'platform_server_settings';
const refreshMs = 30_000;

// Lower-priority names that earlier releases used. Keep their existing read order.
const legacyNames = new Map([
    ['KB_PER_CHUNK_TOKENS', 'EMAIL_KB_PER_CHUNK_TOKENS'],
    ['KB_INJECT_TOKENS', 'EMAIL_KB_INJECT_TOKENS'],
    ['DATATABLE_MIRROR_ROW_CAP', 'DATATABLE_NC_ROW_CAP'],
    ['STUDIO_AI_CALL_TIMEOUT_MS', 'STUDIO_APP_AI_TIMEOUT_MS'],
    ['STUDIO_APP_GOLIVE_FAST_BUDGET_MS', 'STUDIO_MCP_RUN_TESTS_BUDGET_MS'],
]);

type Change = { name: string; value: number | null };
type Edit = { revision: number; changes: Change[] };
type Config = Pick<typeof import('./configStore.js'), 'getConfigFresh' | 'mutateConfig'>;
type Audit = typeof import('./user/audit.js').logAccessAudit;
const config = (): Config => nodeRequire('./configStore');

function snapshot(data: unknown): Snapshot {
    const row = data as Partial<Snapshot> | null;
    const revision = row?.revision;
    const values: Record<string, number> = {};
    if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) return { revision: 0, values };
    // A previous release may have supported other names or more permissive bounds.
    for (const [name, value] of Object.entries(row?.values ?? {})) {
        const spec = settings.get(name);
        if (spec && accepts(spec, value)) values[name] = value;
    }
    return { revision, values };
}

export function validChanges(changes: Change[]): boolean {
    const seen = new Set<string>();
    for (const { name, value } of changes) {
        const spec = settings.get(name);
        if (!spec || seen.has(name) || (value !== null && !accepts(spec, value))) return false;
        seen.add(name);
    }
    return changes.length > 0;
}

function apply(before: Snapshot, edit: Edit): Snapshot {
    if (edit.revision !== before.revision) {
        throw conflict('settings_changed', 'Another administrator saved changes. Reload the server settings and review your changes.');
    }
    const values = { ...before.values };
    for (const { name, value } of edit.changes) {
        if (value === null) delete values[name];
        else values[name] = value;
    }
    return { revision: before.revision + 1, values };
}

export async function saveSettings(edit: Edit, userId: string | undefined, store = config(), audit?: Audit) {
    if (!validChanges(edit.changes)) {
        throw badRequest('invalid_server_setting', 'Choose each editable setting once and use a value within its range.');
    }
    const result = await store.mutateConfig(KEY, (data: unknown) => apply(snapshot(data), edit));
    const committed = snapshot(result);
    install(settings, committed);
    const logAccessAudit: Audit = audit ?? nodeRequire('./user/audit').logAccessAudit;
    // Audit only the requested values, choice indices and resets, never environment values.
    await logAccessAudit('server_settings_updated', 'server_settings', KEY, userId,
        { revision: edit.revision }, { revision: committed.revision, changes: edit.changes });
    return describeSettings();
}

export async function loadAtBoot(store = config()): Promise<void> {
    install(settings, snapshot(await store.getConfigFresh(KEY)), true);
}

async function refresh(store: Config): Promise<void> {
    install(settings, snapshot(await store.getConfigFresh(KEY)));
}

let timer: ReturnType<typeof setInterval> | undefined;

/** Other replicas see a commit within one refresh, even without PostgreSQL LISTEN. */
export function start(): void {
    if (timer) return;
    const log = nodeRequire('../telemetry/log') as typeof import('../telemetry/log.js');
    let reading = false;
    timer = setInterval(async () => {
        if (reading) return;
        reading = true;
        try {
            await refresh(config());
        } catch {
            log.warn('[ServerSettings] Refresh failed, keeping the previous settings');
        } finally {
            reading = false;
        }
    }, refreshMs);
    timer.unref();
}

/** Map known spellings to the same options as their existing readers. Never return free text. */
function environmentValue(spec: Setting, raw: string | undefined) {
    if (!raw) return null;
    if (!spec.options) return Number(raw);
    // These consumers check exactly against the literal "false".
    if (spec.options[0] === 'false') return spec.options.indexOf(raw);
    const word = raw.toLowerCase();
    if (spec.name === 'CPU_PIPELINES_PREWARM') {
        if (['0', 'false', 'none'].includes(word)) return 0;
        if (word === 'true') return 2;
    }
    if (spec.options[0] === '0') {
        if (['off', 'no', 'false'].includes(word)) return 0;
        if (['on', 'yes', 'true'].includes(word)) return 1;
    }
    return spec.options.findIndex(value => value.toLowerCase() === word);
}

function describe(spec: Setting, saved: Snapshot) {
    // Only the reviewed options and numbers may leave the server. An accidental
    // credential in one of these fields must never be echoed to the browser.
    const input = process.env[spec.name];
    const primary = spec.options?.[0] === 'false' ? input : input?.trim();
    const alias = primary ? undefined : legacyNames.get(spec.name);
    const raw = alias ? process.env[alias]?.trim() : primary;
    // MCP has always required the exact literal '1', including whitespace.
    const number = spec.group === 'mcpAccess' && input ? Number(input === '1') : environmentValue(spec, raw);
    const environment = accepts(spec, number) ? number : null;
    const override = saved.values[spec.name] ?? null;
    const active = activeOverride(spec.name) ?? null;
    return {
        ...spec, environment, environmentName: alias && raw ? alias : spec.name,
        invalidEnvironment: !!raw && environment === null,
        override, active, pending: active !== override,
    };
}

export async function readSettings(store = config()) {
    await refresh(store);
    return describeSettings();
}

function describeSettings() {
    const saved = savedSettings();
    return {
        revision: saved.revision,
        refreshSeconds: refreshMs / 1000,
        settings: Array.from(settings.values(), spec => describe(spec, saved)),
        reference: nodeRequire('../config/serverSettings/reference.generated.json') as Record<string, string[]>,
    };
}
