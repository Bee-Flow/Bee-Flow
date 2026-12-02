/**
 * Dependencies of resolveFileSelection (./fileSelection.mts) for tests: the real worker jobs, run on
 * this thread, over the bytes `read()` gives; the Privacy Shield scan and which jobs exist injected.
 */
'use strict';

const { runOoxmlJobInProcess } = require('../../../core/documents/ooxml/worker.mts');
const sources = require('../../../core/documents/preview/selectionSources.mts');

/**
 * @param {() => Buffer | Promise<Buffer>} read
 * @param {{ scan?: (text: string, name: string) => Promise<{ text: string } | { blocked: true }>, hasJob?: (name: string) => boolean, runJob?: Function }} [over]
 */
function selectionDeps(read, { scan = async (text) => ({ text }), hasJob = sources.hasOoxmlJob, runJob = (r) => runOoxmlJobInProcess(r) } = {}) {
    const calls = { read: [], scanned: [] };
    const jobs = { runJob, hasJob };
    return {
        calls,
        readBytes: async (key, userId) => { calls.read.push([key, userId]); return read(); },
        describe: async (bytes, refs, file) => (await runOoxmlJobInProcess({ handler: 'pptx.selection', buffer: bytes, args: { refs, file } })).result,
        describeCells: (bytes, refs, file) => sources.describeCells(bytes, refs, file, jobs),
        describeQuotes: (bytes, input, file) => sources.describeQuotes(bytes, input, file, jobs),
        scan: async (text, name) => { calls.scanned.push([text, name]); return scan(text, name); },
    };
}

module.exports = { selectionDeps };
