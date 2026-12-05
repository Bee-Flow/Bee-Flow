/**
 * Filling in together, the pure half: who can be asked, the line under each
 * field (who filled it in, who was asked), which fields are asked of the
 * reader, and the one thing to do next. The rules are the web's own
 * (mirror/projectFillModel.ts); the phone reads a project's people as
 * `ProjectPeople`, which `membersOf` turns into the member list those rules take.
 */

import type { TranslateFn } from '@/core/i18n';

import { membersOf, type ProjectPeople } from '../api/templateFill';
import { colleaguesOf as colleaguesOfMembers, nameFor as nameForMember, type Colleague } from '../mirror/projectFillModel';

export { askedOfMe, fieldHints, guideStep } from '../mirror/projectFillModel';
export type { Colleague, FieldHint, GuideInput, GuideStep } from '../mirror/projectFillModel';

/** The project's people who may edit it (owner and editors), without the reader. */
export function colleaguesOf(people: ProjectPeople | undefined, meId: string | null): Colleague[] {
    return colleaguesOfMembers(membersOf(people), meId);
}

/** A person's name as this reader sees it: "you" for themselves. */
export function nameFor(people: ProjectPeople | undefined, meId: string | null, id: string, t: TranslateFn): string {
    return nameForMember(membersOf(people), meId, id, t);
}
