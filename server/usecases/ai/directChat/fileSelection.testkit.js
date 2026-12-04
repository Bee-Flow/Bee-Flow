/**
 * Dependencies of resolveFileSelection (./fileSelection.mts) for tests: the real worker jobs, run on
 * this thread, over the bytes `read()` gives; the Privacy Shield scan and the job runner injected.
 */
'use strict';

const { runOoxmlJobInProcess } = require('../../../core/documents/ooxml/worker.mts');
const sources = require('../../../core/documents/preview/selectionSources.mts');

/**
 * @param {() => Buffer | Promise<Buffer>} read
 * @param {{ scan?: (text: string, name: string) => Promise<{ text: string } | { blocked: true }>, runJob?: Function }} [over]
 */
function selectionDeps(read, { scan = async (text) => ({ text }), runJob = (r) => runOoxmlJobInProcess(r) } = {}) {
    const calls = { read: [], scanned: [] };
    const jobs = { runJob };
    return {
        calls,
        readBytes: async (key, userId) => { calls.read.push([key, userId]); return read(); },
        describe: (bytes, refs, file, quotes) => sources.selectionJob('pptx.selection', bytes, refs, file, sources.withJobArgs(jobs, quotes?.length ? { quotes } : {})),
        describeCells: (bytes, refs, file) => sources.describeCells(bytes, refs, file, jobs),
        describeQuotes: (bytes, input, file) => sources.describeQuotes(bytes, input, file, jobs),
        scan: async (text, name) => { calls.scanned.push([text, name]); return scan(text, name); },
    };
}

module.exports = { selectionDeps };
