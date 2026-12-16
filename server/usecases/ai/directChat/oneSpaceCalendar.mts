/** Only the trusted Calendar editor can start a fresh form in this request.
 * A new id, a click or an unverified editor dismissal never unlocks a repeat. */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { ToolPage } from '../../../core/conversation/oneSpacePage.mts';

type Control = ToolPage['controls'][number];
type View = Pick<ToolPage, 'app' | 'sections' | 'controls'>;
export type ScreenStep = { key: string; event?: 'title' | 'slot' | 'location' | 'description' | 'save'; value?: string };
const overview = new Set([
    'Formulier voor een nieuwe afspraak openen', 'Open the new event form',
    'Navigatie openen', 'Open navigation', 'Kalendernavigatie openen', 'Open calendar navigation',
]);
const title = /^(?:Afspraaktitel invullen|Fill in event title)$/;
const times = /^(?:Tijdvak invullen|Set event times)(?: |$)/;
const location = /^(?:Afspraaklocatie invullen|Fill in event location)$/;
const description = /^(?:Afspraakomschrijving invullen|Fill in event description)$/;
const save = /^(?:Nieuwe afspraak opslaan|Save new event)(?: |$)/;
const editor = /^(?:Nieuwe afspraak|New event)$/;
const localMinute = z.iso.datetime({ local: true, precision: -1 });
const normal = (text: string) => text.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase();
const hash = (parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');

function field(items: string[], prefix: RegExp): string | undefined {
    const lines = items.filter(item => prefix.test(item));
    return lines.length === 1 ? lines[0].replace(prefix, '').trim() : undefined;
}

function validZone(zone: string): boolean {
    try {
        new Intl.DateTimeFormat('en', { timeZone: zone });
        return true;
    } catch { return false; }
}

function form(page: View) {
    const sections = page.sections.filter(section => editor.test(section.label));
    if (sections.length !== 1) return null;
    const { items } = sections[0];
    const calendar = field(items, /^(?:Agenda|Calendar) · /);
    const summary = field(items, /^(?:Titel|Title) · /);
    const slot = field(items, /^(?:Tijdvak|Time slot) · /);
    const zoneLabel = /^(?:Tijdzone|Time zone) · /;
    const zone = field(items, zoneLabel);
    if (items.some(item => zoneLabel.test(item)) && (!zone || !validZone(zone))) return null;
    return calendar && summary && slot ? { calendar, summary, slot, zone } : null;
}

function validSlot(slot: string, label: string): boolean {
    const parts = slot.split(' - ');
    if (parts.length !== 2 || parts[0] >= parts[1]) return false;
    if (!parts.every(part => /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(part)
        && localMinute.safeParse(part.replace(' ', 'T')).success)) return false;
    return label === 'Nieuwe afspraak opslaan · ' + parts[0] || label === 'Save new event · ' + parts[0];
}

function returned(page: ToolPage): boolean {
    return page.app === 'calendar' && !page.sections.some(section => editor.test(section.label))
        && !page.controls.some(c => save.test(c.label) || title.test(c.label) || times.test(c.label) || location.test(c.label) || description.test(c.label))
        && page.controls.some(c => c.kind === 'activate' && overview.has(c.label));
}

export class CalendarSequence {
    private generation = 0;
    private title?: string;
    private slot?: string;
    private native = false;

    /** Undefined keeps the ordinary repeat guard. Null stops the turn. */
    control(page: ToolPage, display: View, control: Control, value?: string): ScreenStep | null | undefined {
        if (page.app !== 'calendar') return;
        const { kind, label } = control;
        if (kind === 'activate' && save.test(label)) return this.saveStep(page, display, label);
        const open = kind === 'activate' && overview.has(label);
        const event = kind === 'fill' && value ? this.editorField(page, label) : undefined;
        if (!open && !event) return;
        return { key: hash(['calendar', this.generation, kind, event || label, value]), event, value };
    }

    private editorField(page: ToolPage, label: string) {
        if (!page.sections.some(section => editor.test(section.label))) return;
        if (title.test(label)) return 'title' as const;
        if (times.test(label)) return 'slot' as const;
        if (location.test(label)) return 'location' as const;
        if (description.test(label)) return 'description' as const;
    }

    private saveStep(page: ToolPage, display: View, label: string): ScreenStep | null {
        const fields = form(page);
        if (this.native || !fields || !validSlot(fields.slot, label)) return null;
        // A privacy filter may have masked the destination or time. The
        // host and the model must see the same fields before a save.
        if (JSON.stringify(fields) !== JSON.stringify(form(display))) return null;
        if (this.title && normal(this.title) !== normal(fields.summary)) return null;
        if (this.slot && this.slot.trim() !== fields.slot) return null;
        // The save identity stays the same across all editor generations.
        return { key: hash(['event', normal(fields.calendar), normal(fields.summary), fields.slot]), event: 'save' };
    }

    applied(step: ScreenStep, previous: ToolPage, next: ToolPage): boolean {
        if (step.event === 'title' || step.event === 'slot') this[step.event] = step.value;
        if (step.event !== 'save') return true;
        if (previous.pageId === next.pageId || !returned(next)) return false;
        this.generation++;
        this.title = this.slot = undefined;
        return true;
    }

    /** Native timestamps use offsets. A visible local time has no reliable
     * offset, so do not switch write paths to retry the same event. */
    nativeKey(args: Record<string, unknown>): string | null {
        if (this.generation) return null;
        return hash(['native event', args.calendar, normal(String(args.summary)), !!args.allDay,
            Date.parse(String(args.start)), Date.parse(String(args.end))]);
    }

    nativeSaved(): void {
        this.native = true;
    }
}
