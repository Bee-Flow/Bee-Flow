/**
 * The read-aloud text for voice-profile enrolment. It only keeps the person
 * talking naturally for the ~25 seconds a good profile needs; any language
 * works acoustically, so a locale without a passage reads the English one.
 */

const PASSAGES: Record<string, string[]> = {
    nl: [
        'Goedemorgen, ik neem dit fragment op zodat Bee Flow mijn stem later kan herkennen in vergaderingen. Ik spreek rustig en op mijn normale toon, precies zoals ik dat in een gesprek met collega’s zou doen.',
        'Buiten schijnt de zon, terwijl ik hier bij het raam zit en nadenk over de planning van volgende week. Zullen we dinsdag om half elf beginnen? Dan bespreken we de nieuwe afspraken en de vragen die nog openstaan.',
    ],
    en: [
        'Good morning. I am recording this short passage so that Bee Flow can recognise my voice in future meetings. I am speaking calmly, in my normal tone, exactly the way I would talk with a colleague.',
        'Outside, the weather is changing again, and I am thinking about the plan for next week. Shall we start on Tuesday at half past ten? Then we can go through the new agreements and the open questions.',
    ],
};

export function passageFor(locale?: string | null): string[] {
    const key = String(locale || 'en').slice(0, 2).toLowerCase();
    return PASSAGES[key] ?? (PASSAGES.en as string[]);
}
