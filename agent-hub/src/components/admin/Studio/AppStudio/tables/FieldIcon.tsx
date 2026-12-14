import { Braces, CalendarDays, CheckSquare, CircuitBoard, Hash, Link2, Type, File, UserRound, ListFilter, type LucideIcon } from 'lucide-react';

const TYPES: Record<string, LucideIcon> = {
    number: Hash, integer: Hash, autonumber: Hash, date: CalendarDays, datetime: CalendarDays, bool: CheckSquare,
    relation: Link2, lookup: Link2, computed: CircuitBoard, json: Braces,
    file: File, user: UserRound, select: ListFilter, multiselect: ListFilter, rollup: CircuitBoard,
};

export function FieldIcon({ type, size = 14 }: { type: string; size?: number }) {
    const Icon = Object.hasOwn(TYPES, type) ? TYPES[type] : Type;
    return <Icon size={size} aria-hidden />;
}
