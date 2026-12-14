'use strict';

/**
 * A person's own say over the reports an app mails (routes/studio/appReportDelivery.mts): the answer
 * also says whether report delivery is on for the app's organisation, which the editor reads before it
 * offers a threshold trigger.
 *
 * Run: cd server && NODE_ENV=test node --require ./testUtils/registerFeatures.js --test routes/studio/appReportDelivery.test.js
 */

process.env.STUDIO_REPORT_DELIVERY_ENABLED = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const configStore = require('../../stores/configStore');
const context = require('./appDataContext');
const { _setOrgStore } = require('../../appStudio/featureSwitch.mts');
const { getDeliveryPreference } = require('./appReportDelivery.mts');

const APP = { id: 'app-1', userId: 'owner-1', organizationId: 'org-1', publishedDefinition: {} };
context.loadVisibleApp = async () => APP;
configStore.getConfig = async () => null;

const answer = async () => {
    let body = null;
    await getDeliveryPreference({ params: { id: 'app-1' }, session: { user: { id: 'u-1' } } }, { json: (b) => { body = b; } });
    return body;
};

test('the answer says whether report delivery is on for the app\'s organisation', async (t) => {
    let settings = {};
    _setOrgStore({ read: async () => settings, write: async (_org, value) => { settings = value; } });
    t.after(() => _setOrgStore());

    assert.deepEqual(await answer(), { deliver: true, offered: false, available: true });
    settings = { report_delivery: false };
    assert.equal((await answer()).available, false);
});
