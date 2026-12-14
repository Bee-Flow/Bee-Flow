import type { OrbStep } from '@/api/coworkPlan.types';
import { useEffect, useRef } from 'react';
import { Mic, Sparkles, Workflow, Save, ScanLine, Play, Wrench, Pencil, CircleX, Boxes, Send, Hand } from 'lucide-react';
import IntegrationLogo from '@/components/automation/Builder/flow/nodes/IntegrationLogo';
import { paletteItemForType } from '@/components/automation/Builder/flow/stepPalette';
import { readOrbGlyph, type NeuralGlyph } from './coworkOrbGlyph';

const ICONS = { thinking: Sparkles, creating: Workflow, saving: Save, testing: ScanLine, executing: Play, repair: Wrench, rest: null, edit: Pencil, discard: CircleX, deliver: Send, ask: Hand };
export interface OrbWork { flow?: OrbStep[]; focus?: number; action?: keyof typeof ICONS; apps?: (string | null | undefined)[] | null; stepType?: string }

export default function CoworkOrbSources({ action = 'thinking', apps, flow, focus, stepType, onRead }: OrbWork & { onRead: (marks: (NeuralGlyph | null)[]) => void }) {
    const source = useRef<HTMLDivElement>(null);
    const ids = [...new Set(apps?.filter((app): app is string => !!app))];
    const steps = flow?.map(step => ({
        id: step.id, app: step.app, Icon: paletteItemForType(step.type ?? '')?.icon ??
            (step.kind === 'ai' ? Sparkles : step.kind === 'ask' ? Hand : step.kind === 'deliver' ? Send : Boxes),
    })) ?? [];
    const marks = steps.length ? steps : ids.map(id => ({ id, app: id, Icon: id === 'meeting-notes' ? Mic : Boxes }));
    const fallback = ICONS[action];
    if (fallback && !steps[focus ?? -1]) {
        marks.push({ id: 'activity-' + action, app: stepType ? ids[0] : null, Icon: paletteItemForType(stepType ?? '')?.icon ?? fallback });
    }
    const key = JSON.stringify([marks.map(mark => [mark.id, mark.app]), flow?.map(s => [s.type, s.kind]), stepType]);
    useEffect(() => {
        const root = source.current;
        if (!root || typeof CanvasRenderingContext2D === 'undefined' || typeof Path2D === 'undefined') return;
        if (!root.childElementCount) {
            onRead([]);
            return;
        }
        let version = 0;
        const read = async () => {
            const current = ++version;
            const marks = await Promise.all(Array.from(root.children, readOrbGlyph));
            if (version === current) onRead(marks);
        };
        void read();
        const observer = new MutationObserver(() => { void read(); });
        observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true });
        return () => { version++; observer.disconnect(); };
    }, [key, onRead]);
    // Out of sight but laid out: a logo paints through the ids in its SVG, and one that is not laid out takes the same
    // logo elsewhere on the page down with it.
    return <div aria-hidden="true" className="pointer-events-none absolute size-0 overflow-hidden opacity-0" ref={source}>{marks.map(({ id, app, Icon }) => <span key={id} data-mark={id}>
        {app ? <IntegrationLogo integrationId={app} size={40} fallback={<Icon />} /> : <Icon />}
    </span>)}</div>;
}
