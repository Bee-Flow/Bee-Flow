import { cx, TEXT_XS } from '@/ui/cx';
import { FACE_TONES, initialsOf, type MeetingPerson } from '../lib/meetingPeople';

/** One face: the initials in the person's tint (by position, the same on every surface of the page). */
export function Face({ person, index, size = 'md', className }: { person: MeetingPerson; index: number; size?: 'sm' | 'md'; className?: string }) {
    return (
        <span
            aria-hidden="true"
            title={person.name}
            className={cx(
                'inline-grid shrink-0 place-items-center rounded-full font-semibold ring-2 ring-[var(--ui-bg-surface)]',
                size === 'sm' ? 'size-5 text-[10px]' : cx('size-7', TEXT_XS),
                FACE_TONES[index % FACE_TONES.length],
                className,
            )}
        >
            {initialsOf(person)}
        </span>
    );
}

/** Up to `max` overlapping faces and "+N"; the names are the caller's text beside it. */
export default function MeetingFaces({ people, max = 5 }: { people: readonly MeetingPerson[]; max?: number }) {
    if (people.length === 0) return null;
    const shown = people.slice(0, max);
    const rest = people.length - shown.length;
    return (
        <span className="flex items-center -space-x-1.5" data-testid="meeting-faces">
            {shown.map((p, i) => <Face key={p.id} person={p} index={i} />)}
            {rest > 0 && (
                <span aria-hidden="true" className={cx('inline-grid size-7 place-items-center rounded-full bg-[var(--ui-bg-subtle)] font-medium text-[var(--ui-text-muted)] ring-2 ring-[var(--ui-bg-surface)]', TEXT_XS)}>
                    +{rest}
                </span>
            )}
        </span>
    );
}
