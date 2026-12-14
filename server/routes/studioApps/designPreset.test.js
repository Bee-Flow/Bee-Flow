'use strict';

process.env.STUDIO_APP_ENGINE = 'pg';

const test = require('node:test');
const assert = require('node:assert/strict');
const { useBuilderOrg } = require('../../testUtils/studioAppBuilders');

test('POST / starts an empty draft with the chosen look, before the first builder turn', { timeout: 120_000 }, async (t) => {
    const org = useBuilderOrg();
    t.after(() => org.close());
    await org.setup();
    const api = org.serve(require('../studioApps'));
    const { validateAppDefinition } = require('../../appStudio/validate');
    const { ALL_APP_DESIGN_PRESETS } = require('../../appStudio/appDesignPresets');
    for (const preset of ALL_APP_DESIGN_PRESETS) {
        const res = await api.call('POST', '/api/studio-apps', { body: { name: 'Fictional sales', designPreset: preset.id } });
        assert.equal(res.status, 200);
        const app = await require('../../stores/studioAppStore').getStudioApp(res.body.app.id);
        const def = app.definition;
        const check = validateAppDefinition(def);
        assert.strictEqual(check.ok, true, JSON.stringify(check.errors));
        assert.strictEqual(def.design.preset, preset.id);
        assert.strictEqual(def.theme.appearance, preset.theme.appearance);
        assert.strictEqual(def.nav.style, preset.navStyle);
        assert.strictEqual(def.screens.length, 1);
        assert.strictEqual(app.definitionVersion, 1);
        assert.strictEqual(app.isPublished, false);
    }
    for (const body of [{ designPreset: 'unavailable' }, { designPreset: 'cloud', templateId: 'app-request-form' }]) {
        const refused = await api.call('POST', '/api/studio-apps', { body });
        assert.strictEqual(refused.status, 400);
    }
});
