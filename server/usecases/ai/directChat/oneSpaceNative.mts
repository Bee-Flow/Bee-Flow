/** Native calls always use the authenticated Nextcloud entry in the standard
 * dispatcher. Reads pass the ordinary argument and result policy. A write is
 * checked again in a separate request after an explicit human decision. */
import { createRequire } from 'node:module';
import type { Request } from 'express';
import { pageLine } from '../../../core/conversation/oneSpacePage.mts';
import { changeLabels, checkedArguments, nativeCatalog, type Tool } from './oneSpaceCatalog.mts';
import { destinationOf } from './oneSpaceDestination.mts';
import type { Identity } from './oneSpaceDecisions.mts';

const nodeRequire = createRequire(import.meta.url);
type Args = Record<string, unknown>;
export type Rooms = Map<string, { token: string; name: string }>;
export interface NativeContext { req: Request; owner: Identity; shield?: unknown; current?: () => boolean | Promise<boolean> }
export interface Change { name: string; label: string; summary: string[]; args: Args; room?: string; destination: string }
const listRooms = 'nextcloud_talk_list_rooms';
const sendMessage = 'nextcloud_talk_send_message';
const refused = { error: 'Unavailable, outside the permitted Nextcloud scope, or blocked by privacy settings. No change was made.' };
const plain = (value: unknown): value is string => pageLine(300).safeParse(value).success;
const asObject = (value: unknown): Args => value && typeof value === 'object' && !Array.isArray(value) ? value as Args : {};

function target(ctx: NativeContext) {
    return { userId: ctx.owner.userId, orgId: ctx.owner.orgId, session: ctx.req.session };
}

async function allowed(ctx: NativeContext, toolName: string, args: Args): Promise<boolean> {
    const { checkToolCall } = nodeRequire('../../../core/integrations/ncScopeGuard.js') as typeof import('../../../core/integrations/ncScopeGuard.js');
    if (await checkToolCall({ ...target(ctx), toolName, toolArgs: args })) return false;
    if (!ctx.shield) return true;
    const { refuseToolCall } = nodeRequire('../../../core/privacy/toolPiiGate.js') as typeof import('../../../core/privacy/toolPiiGate.js');
    return !await refuseToolCall({ toolName, args, shield: ctx.shield, tag: 'OneSpace' });
}

async function execute(ctx: NativeContext, name: string, args: Args): Promise<Args> {
    if (!await allowed(ctx, name, args) || await ctx.current?.() === false) return refused;
    const { executeTool } = nodeRequire('../../../core/tools/toolDispatcher.js') as typeof import('../../../core/tools/toolDispatcher.js');
    const data: unknown = await executeTool(name, args, {
        ...target(ctx), agentId: null, conversationId: ctx.owner.conversationId, req: ctx.req,
    });
    const row = asObject(data);
    return row.error || data == null || row.success === false ? refused : Array.isArray(data) ? { results: data } : row;
}

function visibleRooms(data: Args) {
    if (!Array.isArray(data.rooms)) return [];
    return data.rooms.map(asObject).flatMap(({ token, name, unreadMessages, readOnly }) =>
        typeof token === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(token) && plain(name) && name.length <= 160
            ? [{ token, name, unread: Number(unreadMessages || 0), readOnly: !!readOnly }] : []);
}

/** Replace opaque Talk tokens with turn-local handles. Repeated lookups keep
 * their handles, but a token guessed by a model is never a valid handle. */
function roomList(data: Args, rooms: Rooms, query: unknown): Args {
    const all = visibleRooms(data);
    const match = String(query || '').toLowerCase();
    const found = all.filter(item => item.name.toLowerCase().includes(match)).slice(0, 40);
    return { rooms: found.map(({ token, name, unread, readOnly }) => {
        const existing = [...rooms].find(([, room]) => room.token === token);
        const ref = existing?.[0] ?? 'room-' + (rooms.size + 1);
        rooms.set(ref, { token, name });
        return { token: ref, name, unread, readOnly };
    }) };
}

async function verifiedRoom(ctx: NativeContext, token: unknown, name: string): Promise<boolean> {
    const all = visibleRooms(await execute(ctx, listRooms, {}));
    const matches = all.filter(room => room.name.toLowerCase() === name.toLowerCase());
    return matches.length === 1 && matches[0].token === token && matches[0].name === name && !matches[0].readOnly;
}

function prepare(name: string, args: Args, destination: string, room?: string): Change | null {
    const label = changeLabels.get(name);
    if (!label || !Object.keys(args).length) return null;
    const summary = room ? ['Talk · ' + room, String(args.message)]
        : Object.entries(args).map(([field, value]) => field + ' · ' + String(value));
    if (destination) summary.unshift(destination);
    if (summary.length > 8 || !summary.every(plain)) return null;
    return { name, args, room, label, summary, destination };
}

/** Remove opaque fields and limit returned material before it reaches the
 * page turn. This also applies to error responses and Talk search results. */
function clean(input: unknown, depth = 0): unknown {
    if (depth > 5 || input == null) return undefined;
    if (typeof input === 'string') {
        const value = input.replace(/[\r\n\t]+/g, ' ').slice(0, 1200);
        return pageLine(1200).safeParse(value).success ? value : undefined;
    }
    if (typeof input === 'boolean' || typeof input === 'number') return input;
    if (Array.isArray(input)) return input.slice(0, 40).map(v => clean(v, depth + 1));
    const fields = Object.entries(asObject(input)).filter(([key]) =>
        /^[a-zA-Z0-9_-]{1,55}$/.test(key) && !/token|secret|credential|auth|href|html|url|password|hash|raw|attributes|binary|base64|data$/i.test(key));
    return Object.fromEntries(fields.slice(0, 32).map(([key, value]) => [key, clean(value, depth + 1)]));
}

async function prepareNative(ctx: NativeContext, name: string, args: Args, room?: { name: string }) {
    if (!await allowed(ctx, name, args)) return { result: refused };
    if (name === sendMessage && (!room || !await verifiedRoom(ctx, args.token, room.name))) {
        return { result: { error: 'Choose a unique, writable Talk conversation before preparing a message.' } };
    }
    const destination = await destinationOf(name, args, (read, fields) => execute(ctx, read, fields));
    if (destination === null) return { result: { error: 'Verify the writable destination and details first. For an event provide both times with offsets and no attendees.' } };
    const change = prepare(name, args, destination, room?.name);
    return change ? { change } : { result: { error: 'A complete, short plain text preview is required before review.' } };
}

export async function nativeCall(ctx: NativeContext, tool: Tool, value: unknown, rooms: Rooms): Promise<{ change?: Change; result?: unknown; askApproval?: boolean }> {
    const name = tool.function.name;
    const args = checkedArguments(tool, value);
    if (!args) return { result: { error: 'Use only the advertised plain fields. Long or formatted messages must be drafted manually.' } };
    const isTalk = name.startsWith('nextcloud_talk_');
    const room = isTalk && args.token ? rooms.get(String(args.token)) : undefined;
    if (isTalk && args.token && !room) return { result: { error: 'Find the conversation by name with nextcloud_talk_list_rooms first.' } };
    if (room) args.token = room.token;
    // Reviewing a room must leave the account's unread marker untouched.
    if (name === 'nextcloud_talk_list_messages') args.setReadMarker = false;
    if (name === listRooms) {
        const data = await execute(ctx, name, {});
        return { result: data.error ? refused : roomList(data, rooms, args.query) };
    }
    if (changeLabels.has(name)) {
        // This is a decision for the host, never a Nextcloud argument.
        const { askApproval, ...operation } = args;
        return { ...await prepareNative(ctx, name, operation, room), askApproval: askApproval === true };
    }
    return { result: clean(await execute(ctx, name, args)) };
}

export async function ownsPrivateChat(owner: Identity): Promise<boolean> {
    const { resolveConversationAccess } = nodeRequire('../../../stores/agent/conversationAccess.js') as typeof import('../../../stores/agent/conversationAccess.js');
    const access = await resolveConversationAccess(owner.conversationId, owner.userId, 'direct');
    return !!access?.isOwner && !!access.canPost && access.sharedScope === 'private';
}

async function stillAvailable(req: Request, owner: Identity, tier: string, change: Change): Promise<boolean> {
    if (!await ownsPrivateChat(owner)) return false;
    const { buildDirectChatToolStack } = nodeRequire('../../../core/tools/directChatToolStack.js') as typeof import('../../../core/tools/directChatToolStack.js');
    const { tools } = await buildDirectChatToolStack({
        userId: owner.userId, session: req.session, isAdmin: !!req.session?.isAdmin, resolvedTier: tier, strict: true,
    });
    const tool = nativeCatalog(tools).get(change.name);
    return !!tool && changeLabels.has(change.name) && !!checkedArguments(tool, change.args);
}

export async function commitChange(req: Request, owner: Identity, tier: string, change: Change, live: () => boolean | Promise<boolean>): Promise<boolean> {
    if (!await stillAvailable(req, owner, tier, change)) return false;
    const { resolveShieldFor } = nodeRequire('../../../core/privacy/orgShield.js') as typeof import('../../../core/privacy/orgShield.js');
    const shield = await resolveShieldFor({ userId: owner.userId, orgId: owner.orgId });
    const ctx = { req, owner, shield, current: live };
    if (change.name === sendMessage && (!change.room || !await verifiedRoom(ctx, change.args.token, change.room))) return false;
    if (!await allowed(ctx, change.name, change.args)) return false;
    const current = await destinationOf(change.name, change.args, (read, fields) => execute(ctx, read, fields));
    if (change.destination !== current) return false;
    const answer = await execute(ctx, change.name, change.args);
    if (answer.error) return false;
    if (answer.moveError) throw new Error('The move could not be verified.');
    if (change.name === 'nextcloud_deck_create_card') return Number.isSafeInteger(answer.id);
    return answer.success === true;
}
