/**
 * The chat home's one greeting: by time of day, with the person's first name.
 * Fixed, never rotated, so the screen reads the same on every visit.
 */
import type { TranslateFn } from '@/hooks/useTranslation';

export type DayPart = 'morning' | 'afternoon' | 'evening';

/** 05:00–11:59 morning, 12:00–17:59 afternoon, the rest evening. */
export function dayPartOf(date: Date): DayPart {
    const h = date.getHours();
    if (h >= 5 && h < 12) return 'morning';
    if (h >= 12 && h < 18) return 'afternoon';
    return 'evening';
}

/** The first word of a display name, or null. */
export function firstNameOf(name: unknown): string | null {
    if (typeof name !== 'string') return null;
    const first = name.trim().split(/\s+/)[0];
    return first || null;
}

export function greetingFor(t: TranslateFn, part: DayPart, name: string | null): string {
    if (name) {
        if (part === 'morning') return t('chat_state.greeting_morning_name', 'Good morning, {name}.', { name });
        if (part === 'afternoon') return t('chat_state.greeting_afternoon_name', 'Good afternoon, {name}.', { name });
        return t('chat_state.greeting_evening_name', 'Good evening, {name}.', { name });
    }
    if (part === 'morning') return t('chat_state.greeting_morning', 'Good morning.');
    if (part === 'afternoon') return t('chat_state.greeting_afternoon', 'Good afternoon.');
    return t('chat_state.greeting_evening', 'Good evening.');
}
