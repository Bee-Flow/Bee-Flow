/**
 * App Studio feature switches: one module for every switch that can turn a part of App Studio
 * off. A switch has two levels, and it is on only when both are:
 *
 *   installation  an env value (`STUDIO_APP_CODE_ENABLED=0` turns it off for every
 *                 organisation on this server); unset means the switch's default
 *   organisation  a setting per organisation, kept in the config store under
 *                 `studio_switches:org:<orgId>` as `{ <switch name>: false }`; missing or
 *                 `true` follows the installation
 *
 * A switch may require another one (`requires`): it is off whenever that one is off.
 *
 *   const sw = defineSwitch({ name: 'app_code', env: 'STUDIO_APP_CODE_ENABLED', defaultOn: true,
 *       label: 'Code in apps' });
 *   if (!(await sw.isOn(app.organizationId))) …           // the one question callers ask
 *   (await sw.state(orgId)).off                           // 'installation' | 'organization' | 'requires'
 *   sw.offSentence(state)                                 // what to tell a person, naming the env value
 *
 * Reading the organisation's setting never fails a request: when the config store cannot be
 * read, the switch follows the installation (the setting is a way to turn something OFF, and
 * an outage of the store must not turn every app's code off). The one test form every switch
 * is tested with is ./featureSwitch.testkit.mts.
 */

import { createRequire } from 'node:module';

const nodeRequire = createRequire(import.meta.url);

export type SwitchOff = 'installation' | 'organization' | 'requires';

export interface SwitchSpec {
    /** The key in the organisation's setting, and the switch's name in messages. */
    name: string;
    /** The env value that turns it off for the whole installation. */
    env: string;
    /** On when the env value is not set. */
    defaultOn: boolean;
    /** What it switches, for a person: "Code in apps". */
    label: string;
    /** A switch that must be on as well. */
    requires?: FeatureSwitch;
}

export interface SwitchState {
    on: boolean;
    /** Which level turned it off; absent when it is on. */
    off?: SwitchOff;
}

type OrgSettings = Record<string, unknown> | null;
interface OrgStore {
    read: (orgId: string) => Promise<OrgSettings>;
    write: (orgId: string, value: Record<string, unknown>) => Promise<void>;
}

export const ORG_SETTING_PREFIX = 'studio_switches:org:';
const OFF_WORDS = new Set(['0', 'false', 'off', 'no']);
const ON_WORDS = new Set(['1', 'true', 'on', 'yes']);

function configStore(): { getConfig: (k: string) => Promise<unknown>; mutateConfig: (k: string, change: () => unknown) => Promise<unknown> } {
    return nodeRequire('../stores/configStore');
}

function isObject(v: unknown): v is Record<string, unknown> {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
}

const DEFAULT_STORE: OrgStore = {
    read: async (orgId) => {
        const value = await configStore().getConfig(`${ORG_SETTING_PREFIX}${orgId}`);
        return isObject(value) ? value : null;
    },
    write: async (orgId, value) => {
        await configStore().mutateConfig(`${ORG_SETTING_PREFIX}${orgId}`, () => value);
    },
};
let orgStore: OrgStore = DEFAULT_STORE;

/** An on/off env value: unset or unknown gives `defaultOn`. */
export function envSwitchOn(env: string, defaultOn: boolean): boolean {
    const raw = String(process.env[env] ?? '').trim().toLowerCase();
    if (OFF_WORDS.has(raw)) return false;
    if (ON_WORDS.has(raw)) return true;
    return defaultOn;
}

async function readOrg(orgId: string): Promise<OrgSettings> {
    try {
        return await orgStore.read(orgId);
    } catch (err) {
        (nodeRequire('../utils/bestEffort') as { fallback: (where: string, e: unknown) => void })
            .fallback('appStudio/featureSwitch:readOrg', err);
        return null;
    }
}

export class FeatureSwitch {
    readonly name: string;
    readonly env: string;
    readonly defaultOn: boolean;
    readonly label: string;
    readonly requires: FeatureSwitch | null;

    constructor(spec: SwitchSpec) {
        this.name = spec.name;
        this.env = spec.env;
        this.defaultOn = spec.defaultOn;
        this.label = spec.label;
        this.requires = spec.requires || null;
    }

    /** On for this installation (env only, the required switch included). */
    installationOn(): boolean {
        if (this.requires && !this.requires.installationOn()) return false;
        return envSwitchOn(this.env, this.defaultOn);
    }

    /** On or off for an organisation, and which level turned it off. */
    async state(orgId?: string | null): Promise<SwitchState> {
        if (this.requires && !(await this.requires.isOn(orgId))) return { on: false, off: 'requires' };
        if (!envSwitchOn(this.env, this.defaultOn)) return { on: false, off: 'installation' };
        if (!orgId) return { on: true };
        const settings = await readOrg(orgId);
        if (settings && settings[this.name] === false) return { on: false, off: 'organization' };
        return { on: true };
    }

    async isOn(orgId?: string | null): Promise<boolean> {
        return (await this.state(orgId)).on;
    }

    /** One sentence for a switch that is off: what is off, and where it is turned back on. */
    offSentence(state: SwitchState): string {
        if (state.off === 'requires' && this.requires) return `${this.label} needs ${this.requires.label}, which is turned off. ${this.requires.offSentence({ on: false, off: 'installation' })}`;
        if (state.off === 'organization') return `${this.label} is turned off for this organisation (setting "${this.name}"). An administrator of the organisation can turn it back on.`;
        return `${this.label} is turned off on this server (${this.env}=0). The operator turns it back on by removing that value or setting it to 1.`;
    }

    /** Set (true/false) or clear (null: follow the installation) the organisation's setting. */
    async setForOrganization(orgId: string, on: boolean | null): Promise<void> {
        const current = (await orgStore.read(orgId)) || {};
        const next: Record<string, unknown> = { ...current };
        if (on === null) delete next[this.name]; else next[this.name] = on;
        await orgStore.write(orgId, next);
    }
}

const registry = new Map<string, FeatureSwitch>();

/** A new switch. Each name exists once; a second definition with the same name is a programming error. */
export function defineSwitch(spec: SwitchSpec): FeatureSwitch {
    if (registry.has(spec.name)) throw new Error(`The feature switch "${spec.name}" is defined twice.`);
    const sw = new FeatureSwitch(spec);
    registry.set(spec.name, sw);
    return sw;
}

/** Every switch, for a status page or a test. */
export function listSwitches(): FeatureSwitch[] {
    return [...registry.values()];
}

/** For tests: read and write the organisation settings somewhere else; no argument restores the config store. */
export function _setOrgStore(store?: OrgStore): void {
    orgStore = store || DEFAULT_STORE;
}
