// @typecheck strict
'use strict';

const { MICROSOFT_IDENTITY_SCOPES, MICROSOFT_OPTIONAL_SCOPES } = require('../permissionsOAuth');
const { findConnection, PRIMARY_CONNECTION_ID } = require('./microsoftConnections.mts');

/**
 * Only a missing setting on an existing registration means the legacy set.
 * An empty selection means identity only. Never forward arbitrary stored strings.
 * @param {import('./microsoftConnections.mts').MicrosoftProviderConfig} entry
 */
function selectedScopes(entry) {
    const selected = entry.loginScopes;
    if (selected === undefined && entry.clientId) return [...MICROSOFT_OPTIONAL_SCOPES];
    return MICROSOFT_OPTIONAL_SCOPES.filter((scope) => Array.isArray(selected) && selected.includes(scope));
}

/**
 * Called after the connection credentials have been checked, on both OAuth legs.
 * @param {{providers?: {microsoft?: import('./microsoftConnections.mts').MicrosoftProviderConfig}}} config
 * @param {string} [connectionId]
 * @param {string} [requestedScopes] Original authorization request, if captured before the redirect.
 */
function microsoftLoginScopes(config, connectionId, requestedScopes) {
    const entry = connectionId && connectionId !== PRIMARY_CONNECTION_ID
        ? findConnection(config, connectionId) : config.providers?.microsoft;
    // An edit during sign-in can only narrow the exchange. Pre-upgrade
    // sessions have no snapshot and started with the complete catalogue.
    const requested = requestedScopes?.split(' ');
    const optional = selectedScopes(entry || {}).filter((scope) => !requested || requested.includes(scope));
    return [...MICROSOFT_IDENTITY_SCOPES, ...optional];
}

module.exports = { selectedScopes, microsoftLoginScopes };
