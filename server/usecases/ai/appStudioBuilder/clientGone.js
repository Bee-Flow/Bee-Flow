// @typecheck strict
/**
 * App Studio Builder: a turn whose client has stopped it or gone away.
 *
 * After Stop the client adopts the version it holds, so a tool call persisted
 * after that makes its next edit hit a version conflict. The build loop checks
 * between rounds; this is the check between the tool calls of one round.
 */

/**
 * @param {{ clientGone?: boolean }} turn
 * @param {{ res?: { writableEnded?: boolean }, clientAbort?: AbortController }} ctx
 */
function clientIsGone(turn, ctx) {
    return !!turn.clientGone || !!ctx.res?.writableEnded || !!ctx.clientAbort?.signal.aborted;
}

/**
 * When the client is gone: record it and answer every call still to run with a
 * tool message, so the round's messages stay a valid tool_use / tool_result
 * pairing (the turn's persisted history holds prose only, so nothing
 * half-recorded survives the turn anyway). Returns whether the round must stop.
 * @param {{ clientGone?: boolean }} turn
 * @param {{ res?: { writableEnded?: boolean }, clientAbort?: AbortController, messages: Array<Record<string, unknown>> }} ctx
 * @param {Array<{ id: string }>} remaining the calls not yet run
 */
function stopForGoneClient(turn, ctx, remaining) {
    if (!clientIsGone(turn, ctx)) return false;
    turn.clientGone = true;
    for (const call of remaining) {
        ctx.messages.push({ role: 'tool', tool_call_id: call.id, content: 'Not run: the user stopped the build.' });
    }
    return true;
}

module.exports = { clientIsGone, stopForGoneClient };
