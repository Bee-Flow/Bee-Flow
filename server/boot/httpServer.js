// @typecheck strict
'use strict';

/**
 * These phases bracket router registration. Keep imports that read settings
 * inside them so nothing observes defaults before the database snapshot loads.
 * @typedef {import('express-serve-static-core').Express} Express
 */

/** @param {Express} app */
function installMiddleware(app) {
    // TRUST_PROXY_HOPS is a deployment decision. Keep this before IP-based
    // limits and before cookie sessions look at the request protocol.
    app.set('trust proxy', require('./trustProxyHops').parseTrustProxyHops(process.env.TRUST_PROXY_HOPS));
    const http = require('./httpMiddleware');
    http.applyRequestIdAndSecurityHeaders(app);
    require('./lifecycle').installProcessErrorHandlers();
    // Reject disallowed origins before any session or database work. The
    // Stripe raw-body parser must precede the general JSON parser.
    http.applyCors(app);
    http.applyBodyParsers(app);
    require('./requestTiming').mountRequestTiming(app);
}

/**
 * @param {Express} app
 * @param {import('express').ErrorRequestHandler} terminalErrorHandler
 */
function listen(app, terminalErrorHandler) {
    const lifecycle = require('./lifecycle');
    const { runStartupChecks, runStartupTasks } = require('./startupTasks');
    const port = process.env.SERVER_PORT || process.env.PORT || 3001;
    const { getRedis, disconnectRedis } = require('../db');
    const { startRunRelay, stopRunRelay } = require('../core/runEventBus');
    startRunRelay(getRedis(), process.env.MASTER_ENCRYPTION_KEY);
    const { server } = lifecycle.startServer({ app, port, terminalErrorHandler, runStartupChecks, runStartupTasks });
    lifecycle.installGracefulShutdown({
        otel: require('../telemetry/otel'), server,
        disconnectRedis: async () => { stopRunRelay(); await disconnectRedis(); },
    });
}

module.exports = { installMiddleware, listen };
