/**
 * The one test form of a feature switch (./featureSwitch.mts): three cases, the same for every
 * switch, so a new switch is tested by naming what "on" and "off" mean for it.
 *
 *   installation off   the env value says 0, the organisation says nothing  -> off
 *   organisation off   the env value says 1, the organisation says false    -> off
 *   both on            the env value says 1, the organisation says true     -> on
 *
 * A switch that requires another one is tested with that one on: set its env value to 1 around
 * the matrix.
 *
 *   import { switchMatrix } from './featureSwitch.testkit.mts';
 *   switchMatrix(test, appCodeSwitch, async ({ on, orgId }) => {
 *       const shown = await definitionForViewer(def, orgId);
 *       assert.equal(hasCompiled(shown), on);
 *   });
 *
 * Each case sets the env value and an in-memory organisation setting, runs `check`, and puts
 * both back, also when `check` throws.
 */

import { _setOrgStore, type FeatureSwitch } from './featureSwitch.mts';

export interface SwitchCase {
    name: string;
    /** The env value for the case; undefined leaves it unset. */
    env: string | undefined;
    /** The organisation's setting for the switch; undefined says nothing. */
    organization: boolean | undefined;
    /** What the switch is in this case. */
    on: boolean;
}

export const SWITCH_CASES: readonly SwitchCase[] = Object.freeze([
    { name: 'installation off', env: '0', organization: undefined, on: false },
    { name: 'organisation off', env: '1', organization: false, on: false },
    { name: 'both on', env: '1', organization: true, on: true },
]);

export const TEST_ORG_ID = 'org_switch_test';

type TestFn = (name: string, fn: () => Promise<void>) => unknown;
type Check = (c: { on: boolean; orgId: string; name: string }) => Promise<void> | void;

/** Run `fn` with the switch set as in `c` (env and organisation), then put both back. */
export async function withSwitchCase(sw: FeatureSwitch, c: SwitchCase, fn: () => Promise<void> | void, orgId = TEST_ORG_ID): Promise<void> {
    const before = process.env[sw.env];
    const settings = new Map<string, Record<string, unknown>>();
    if (c.organization !== undefined) settings.set(orgId, { [sw.name]: c.organization });
    _setOrgStore({
        read: async (id) => settings.get(id) || null,
        write: async (id, value) => { settings.set(id, value); },
    });
    if (c.env === undefined) delete process.env[sw.env]; else process.env[sw.env] = c.env;
    try {
        await fn();
    } finally {
        if (before === undefined) delete process.env[sw.env]; else process.env[sw.env] = before;
        _setOrgStore();
    }
}

/** One test per case: `check` asserts what the switch does when it is `on` (or not). */
export function switchMatrix(test: TestFn, sw: FeatureSwitch, check: Check): void {
    for (const c of SWITCH_CASES) {
        test(`${sw.name} switch: ${c.name}`, () => withSwitchCase(sw, c, () => check({ on: c.on, orgId: TEST_ORG_ID, name: c.name })));
    }
}
