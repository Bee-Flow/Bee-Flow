'use strict';
// Test support for smoke.test.js, loaded with `node --require` into the
// tavily-search component: its one request to api.tavily.com is answered here,
// with the payload it would have sent, so the smoke can check the request
// without leaving this machine. Not part of any component.
const Module = require('node:module');

const realLoad = Module._load;
Module._load = function load(request, ...rest) {
    const mod = realLoad.call(this, request, ...rest);
    if (request === 'axios') {
        mod.post = async (_url, payload) => ({ status: 200, data: { query: payload.query, results: [], sent: payload } });
    }
    return mod;
};
