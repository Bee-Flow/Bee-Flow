// @typecheck strict
/**
 * For unit tests that stub storage and the database: meeting recordings pass through in clear instead of being
 * sealed under a scope key (core/meetingNotes/sealedAudio.mts), so the test sees the bytes it wrote. Reading stays
 * the real code, which passes a file in clear through. Install it before the module under test is required.
 *
 *   require('../../testUtils/clearSealedAudio').installClearSealedAudio();
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');

function installClearSealedAudio() {
    const real = require('../core/meetingNotes/sealedAudio.mts');
    const filename = require.resolve('../core/meetingNotes/sealedAudio.mts');
    const exports = {
        ...real,
        audioScope: () => ({ type: 'o', id: 'test' }),
        /** @param {string} src @param {string} dest */
        sealFileTo: async (src, dest) => {
            await fs.promises.mkdir(path.dirname(dest), { recursive: true });
            await fs.promises.copyFile(src, dest);
        },
        sealFileInPlace: async () => false,
        /** @param {string} file */
        openToTemp: async (file) => ({ path: file, cleanup: () => {} }),
    };
    require.cache[filename] = /** @type {NodeJS.Module} */ (/** @type {unknown} */ ({ id: filename, filename, loaded: true, exports }));
    return exports;
}

module.exports = { installClearSealedAudio };
