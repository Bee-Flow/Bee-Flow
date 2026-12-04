/**
 * A task's desk (server routes/coworkDeskRoutes.js): the desk it is on or invited to, that desk as its owner sees it,
 * and what the task's owner changes there.
 */

import { api } from '@/core/api/client';
import { field, nullable, pick, shapeListOf, shapeOf } from '@/core/api/contract';

import type { DeskMember, DeskView, ItemDesk, PlannedStart } from '../model/desks';

const desk = (deskId: string) => `/api/cowork/desks/${encodeURIComponent(deskId)}`;
const member = (deskId: string, scheduleId: string) => `${desk(deskId)}/members/${encodeURIComponent(scheduleId)}`;

const readPlannedAfter = nullable(shapeOf({ id: field.str(''), title: field.str(''), ownerName: field.str('') }));

const readItemDesk: (raw: unknown) => ItemDesk | null = nullable(
    shapeOf({
        id: field.str(''),
        name: field.str(''),
        accepted: field.bool(false),
        deskRole: field.strOrNull,
        invitedBy: field.strOrNull,
        plannedAfter: readPlannedAfter,
    }),
);

const readMembers: (raw: unknown) => DeskMember[] = shapeListOf({
    scheduleId: field.str(''),
    title: field.str(''),
    ownerName: field.str(''),
    mine: field.bool(false),
    accepted: field.bool(false),
    after: field.strOrNull,
    deskRole: field.strOrNull,
    handOff: field.oneOfOrNull(['allowed', 'waiting'] as const),
    decidesHandOff: field.bool(false),
});

const readDeskHead = shapeOf({ id: field.str(''), name: field.str(''), isOwner: field.bool(false), ownerName: field.str('') });
const readRoles = shapeListOf({ role: field.str('') });

export function readDeskView(raw: unknown): DeskView {
    return {
        desk: readDeskHead(pick(raw, 'desk')),
        members: readMembers(pick(raw, 'members')).filter((m) => m.scheduleId),
        roles: readRoles(pick(raw, 'roles')).map((r) => r.role).filter(Boolean),
    };
}

export async function getItemDesk(id: string, signal?: AbortSignal): Promise<ItemDesk | null> {
    const found = readItemDesk(pick(await api.get<unknown>(`/api/cowork/${encodeURIComponent(id)}/desk`, { signal }), 'desk'));
    return found?.id ? found : null;
}

export async function getDeskView(deskId: string, signal?: AbortSignal): Promise<DeskView> {
    return readDeskView(await api.get<unknown>(desk(deskId), { signal }));
}

export async function acceptDesk(deskId: string, scheduleId: string): Promise<PlannedStart | null> {
    const raw = pick(await api.post<unknown>(`${member(deskId, scheduleId)}/accept`, {}), 'plannedStart');
    return nullable(shapeOf({ afterTitle: field.str(''), applied: field.bool(false), reason: field.strOrNull }))(raw);
}

/** Decline an invitation, or take the task off the desk. */
export async function leaveDesk(deskId: string, scheduleId: string): Promise<void> {
    await api.delete(member(deskId, scheduleId));
}

export async function setDeskRole(deskId: string, scheduleId: string, deskRole: string | null): Promise<void> {
    await api.put(member(deskId, scheduleId), { deskRole });
}

export async function allowHandOff(deskId: string, followerId: string): Promise<void> {
    await api.post(`${member(deskId, followerId)}/hand-off`, {});
}

export async function withdrawHandOff(deskId: string, followerId: string): Promise<void> {
    await api.delete(`${member(deskId, followerId)}/hand-off`);
}
