// @ts-check
/**
 * Entry point of the converter container: `node src/main.mjs`.
 *
 * At rest only this Node process runs; an office process starts per conversion and ends with it. The profile
 * template is baked into the image; when it is missing (a run outside the image) one is made in the work
 * directory first.
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { readConfig } from './config.mjs';
import { conversionExecutor, createApp } from './app.mjs';
import { createBatchConverter } from './batch.mjs';
import { createLimiter } from './limiter.mjs';
import { bakeProfile } from './profile.mjs';
import { createSofficeConverter } from './soffice.mjs';
import { converterVersion } from './version.mjs';

/** One JSON line per event. @param {string} level */
const logger = (level) => (/** @type {string} */ msg, /** @type {object} */ fields = {}) => {
    process.stdout.write(`${JSON.stringify({ time: new Date().toISOString(), level, msg, ...fields })}\n`);
};
const log = { info: logger('info'), warn: logger('warn') };

const config = readConfig(process.env, (msg) => log.warn(msg));

let template = config.profileTemplate;
if (!fs.existsSync(path.join(template, 'user'))) {
    template = path.join(config.workDir, 'office-profile-template');
    log.warn('no baked profile template; making one', { template });
    await fsp.rm(template, { recursive: true, force: true });
    await bakeProfile(config.soffice, template);
}

const version = await converterVersion(config.soffice);
const office = { soffice: config.soffice, profileTemplate: template, timeoutMs: config.timeoutMs, nice: config.nice };
const execute = conversionExecutor({
    converter: createSofficeConverter(office),
    batchConverter: config.batchMax > 1 ? createBatchConverter({ ...office, workDir: config.workDir }) : undefined,
});
const limiter = createLimiter({ concurrency: config.concurrency, queueMax: config.queueMax, batchMax: config.batchMax, execute });
const server = http.createServer(createApp({ config, limiter, version, log }));
server.requestTimeout = config.timeoutMs * (config.queueMax + 2);
server.listen(config.port, '0.0.0.0', () => {
    log.info('listening', { port: config.port, version, concurrency: config.concurrency, concurrencySource: config.concurrencySource, batchMax: config.batchMax, queueMax: config.queueMax, keyRequired: Boolean(config.apiKey) });
});

for (const signal of /** @type {const} */ (['SIGTERM', 'SIGINT'])) {
    process.on(signal, () => {
        server.close(() => process.exit(0));
        setTimeout(() => process.exit(0), 10_000).unref();
    });
}
