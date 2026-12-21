/** Stream the same real builder route for each model and installation policy. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const load = createRequire(import.meta.url);
type Tiers = Record<string, { modelId: string }>;
type Build = (user: string, tiers: Tiers, modelTier?: string) => Promise<{
    model: unknown;
    toolNames: string[];
    turn: string;
}>;

export function checkModelMenus(buildOnTiers: Build) {
    test('auto selects the most capable configured model and offers the full allowed menu', async () => {
        const { model, toolNames, turn } = await buildOnTiers('u-auto1', {
            fast: { modelId: 'claude-haiku-4-5' },
            standard: { modelId: 'claude-sonnet-4-6' },
            thinking: { modelId: 'claude-opus-4-8' },
            smart: { modelId: 'claude-sonnet-5' },
        });
        assert.deepStrictEqual(model, { modelId: 'claude-sonnet-5', tier: 'smart' });
        assert.ok(toolNames.includes('app_screenshot'));
        assert.ok(toolNames.includes('app_propose_plan') && toolNames.includes('app_dry_run'));
        const { TOOL_SCHEMAS } = load('../../../appStudio/builderTools/schemas');
        const { RECIPE_TOOL_NAMES } = load('../../../appStudio/warehouse/recipeMenu.mts');
        const allowed = TOOL_SCHEMAS.map((tool: { function: { name: string } }) => tool.function.name)
            .filter((name: string) => !RECIPE_TOOL_NAMES.includes(name));
        assert.deepStrictEqual([...toolNames].sort(), [...allowed, 'app_crop_image', 'app_view_image'].sort());
        assert.match(turn, /Code components are ON for this app/);
    });

    test('an explicit small tier gets native editing, managed components and tests without screenshots', async () => {
        const tiers = { fast: { modelId: 'claude-haiku-4-5' }, smart: { modelId: 'claude-sonnet-5' } };
        const { model, toolNames, turn } = await buildOnTiers('u-auto2', tiers, 'fast');
        assert.deepStrictEqual(model, { modelId: 'claude-haiku-4-5', tier: 'fast' });
        const { APP_CORE_TOOL_NAMES } = load('../../../appStudio/builderModelProfiles');
        const { MEASURE_TOOL_NAMES } = load('../../../appStudio/builderPrompt/measuresMenu.mts');
        const { CORE_CODE_TOOL_NAMES } = load('../../../appStudio/code/builderMenu.mts');
        const expected = [
            ...CORE_CODE_TOOL_NAMES, 'app_upsert_test', 'app_run_tests',
            ...APP_CORE_TOOL_NAMES, ...MEASURE_TOOL_NAMES, 'app_crop_image', 'app_view_image',
            'app_preview_analysis', 'app_add_analysis',
            'app_get_data_model', 'app_upsert_dataset', 'app_set_variables', 'app_get_action', 'app_update_step',
            'app_find_nodes', 'app_get_node', 'app_update_screen', 'app_set_shell', 'app_set_nav_groups', 'app_reorder_screens', 'app_dry_run',
        ];
        assert.deepStrictEqual([...toolNames].sort(), expected.sort());
        assert.match(turn, /Code components are ON for this app/);
        assert.match(turn, /LANGUAGE — machine-generated/, 'the turn names the language the person reads in');
    });

    test('an administrator can still withdraw managed tools from every tier', async () => {
        const { withSwitchCase } = load('../../../appStudio/featureSwitch.testkit.mts');
        const { codeComponentsSwitch } = load('../../../appStudio/codePolicy.mts');
        const tiers = { fast: { modelId: 'claude-haiku-4-5' }, smart: { modelId: 'claude-sonnet-5' } };
        await withSwitchCase(codeComponentsSwitch, { name: 'installation off', env: '0', organization: undefined, on: false }, async () => {
            for (const tier of ['fast', 'smart']) {
                const { toolNames, turn } = await buildOnTiers('u-off-' + tier, tiers, tier);
                assert.ok(toolNames.includes('app_add_components'));
                assert.ok(!toolNames.some(name => name.startsWith('app_code_')));
                assert.match(turn, /Code components are OFF for this app/);
            }
        });
    });

    test('auto on a small-only org keeps the configured small model', async () => {
        const { model } = await buildOnTiers('u-auto3', { fast: { modelId: 'claude-haiku-4-5' } });
        assert.deepStrictEqual(model, { modelId: 'claude-haiku-4-5', tier: 'fast' });
    });
}
