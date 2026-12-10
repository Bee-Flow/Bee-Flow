// @typecheck strict
/**
 * Test preload: fills core's feature registries the way index.js does
 * (boot/featureModules.js -> core/featureModules.js, and
 * integrations/integrationClients.js -> core/integrations/integrationClients.js),
 * so a test that drives code reaching a feature module or a provider client by
 * name finds it. scripts/run-tests.mjs passes
 * it as `--require` to every test file; a test run by hand
 * (`node --test x.test.js`) that needs it requires boot/featureModules.js
 * itself, or runs `node --test --require ./testUtils/registerFeatures.js x.test.js`.
 *
 * Only getters are registered: nothing below loads until a lookup asks for it.
 *
 * It also names the App Studio engine of a test run (see below), so that a test file gives the
 * same answer under the runner and by hand.
 */

'use strict';

// The engine the tests run App Studio on unless a test names one: SQLite, which runs in the test
// process, and on which most of the suite compiles and runs App Studio SQL. A server defaults to
// Postgres (utils/engineFlag.js); a test of that engine sets STUDIO_APP_ENGINE = 'pg' or calls
// engineFlag._setForTests('pg') itself. scripts/run-tests.mjs sets the same default.
process.env.STUDIO_APP_ENGINE ??= 'sqlite';

require('../boot/featureModules');
require('../integrations/integrationClients');
