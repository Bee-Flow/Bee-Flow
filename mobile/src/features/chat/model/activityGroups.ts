/**
 * Runs of the same image step in a turn's step list, folded to one line: nine "Cropped an image" rows in a row
 * read as "Cropped 9 images". Only steps that finished well are folded, so a failed or running step keeps its own
 * line (the web's activityGroups.ts, pinned by activityGroups.lockstep.test.ts).
 */

import type { TranslateFn } from '@/core/i18n';

/** The steps that fold, with the sentence for a run of them. */
const RUN_TITLES: Readonly<Record<string, readonly [key: string, fallback: string]>> = {
    crop_image: ['chat_gallery.step_cropped_many', 'Cropped {count} images'],
    generate_image: ['chat_gallery.step_made_images', 'Made {count} images'],
};

/** A run shorter than this keeps its rows. */
const MIN_RUN = 2;

export type StepGroup = { kind: 'one'; index: number } | { kind: 'run'; name: string; indices: number[] };

export function groupSteps(names: readonly (string | undefined)[], statuses: readonly string[]): StepGroup[] {
    const out: StepGroup[] = [];
    let i = 0;
    while (i < names.length) {
        const name = names[i];
        let end = i;
        if (name && Object.hasOwn(RUN_TITLES, name)) {
            while (end + 1 < names.length && names[end + 1] === name && statuses[end + 1] === 'done' && statuses[i] === 'done') end += 1;
        }
        if (name && end - i + 1 >= MIN_RUN) out.push({ kind: 'run', name, indices: Array.from({ length: end - i + 1 }, (_, k) => i + k) });
        else out.push({ kind: 'one', index: i });
        i = end + 1;
    }
    return out;
}

/** The line of a folded run: "Cropped 9 images". */
export function runTitle(name: string, count: number, t: TranslateFn | null | undefined): string {
    const [key, fallback] = RUN_TITLES[name] ?? ['', ''];
    return t ? t(key, fallback, { count }) : fallback.split('{count}').join(String(count));
}
