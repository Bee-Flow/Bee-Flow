import { useState } from 'react';
import { Ban, Bot, ChevronDown, ChevronUp, Clock, Database, Flag, GitBranch, Pencil, Play, Plus, Puzzle, Repeat2, Waypoints } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import { typeGroupOf } from '../flow/nodeTypeColors';
import { nodeDefaultLabel } from '../flow/nodeDefs';

interface Step { id?: unknown; type?: unknown; label?: unknown; name?: unknown }

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

interface Props {
    definition: Record<string, unknown> | null | undefined;
    added: string[];
    changed: string[];
    selected?: string;
    onFilter?: (step: string) => void;
}

const ICONS: Record<string, LucideIcon> = {
    trigger: Play, ai: Bot, app: Puzzle, branch: GitBranch, loop: Repeat2,
    data: Database, pause: Clock, guard: Ban, end: Flag,
};

interface MiniCard { id: string; label: string; family: string; mark: 'new' | 'changed' | null; start?: boolean }

function stepCardLabel(s: Step, type: string, id: string, t: TranslateFn): string {
    if (typeof s.label === 'string' && s.label.trim()) return s.label;
    if (typeof s.name === 'string' && s.name.trim()) return s.name;
    return nodeDefaultLabel(type, t) || type || id;
}

/** The version's steps in order, the start first. */
function miniCards(definition: Props['definition'], added: string[], changed: string[], t: TranslateFn): MiniCard[] {
    const addedSet = new Set(added);
    const changedSet = new Set(changed);
    const markOf = (id: string): MiniCard['mark'] => (addedSet.has(id) ? 'new' : changedSet.has(id) ? 'changed' : null);
    const steps = Array.isArray(definition?.steps) ? definition!.steps as Step[] : [];
    // The start: the primary trigger, then any extra entry triggers. The
    // field diff names a trigger by its own id.
    const cards: MiniCard[] = [];
    const triggers = [definition?.trigger, ...(Array.isArray(definition?.triggers) ? definition!.triggers as unknown[] : [])];
    triggers.forEach((tr, i) => {
        if (!isObj(tr)) return;
        const id = typeof tr.id === 'string' && tr.id ? tr.id : `trigger-${i}`;
        const label = typeof tr.label === 'string' && tr.label.trim() ? tr.label : '';
        cards.push({ id, label, family: 'trigger', mark: markOf(id), start: true });
    });
    for (const s of steps) {
        if (!s || typeof s.id !== 'string') continue;
        const type = typeof s.type === 'string' ? s.type : '';
        if (type === 'note') continue; // a sticky note is not a step
        cards.push({ id: s.id, label: stepCardLabel(s, type, s.id, t), family: typeGroupOf(type) ?? '', mark: markOf(s.id) });
    }
    return cards;
}

function StepTile({ card, selected, onFilter }: { card: MiniCard; selected: boolean; onFilter?: Props['onFilter'] }) {
    const { t } = useTranslation();
    const label = card.start && !card.label ? t('automations.versions.start', 'Start') : card.label;
    const Icon = ICONS[card.family] || Waypoints;
    const added = card.mark === 'new';
    const Marker = added ? Plus : Pencil;
    const change = added ? t('automations.versions.badge.new', 'new') : t('automations.versions.badge.changed', 'changed');
    const base = 'w-full h-full min-h-[50px] flex items-center gap-2 text-left px-2.5 py-1.5 border rounded-lg leading-4 text-[12px]';
    const inner = (
        <>
            <Icon size={15} aria-hidden="true" className="shrink-0" />
            <span className="line-clamp-2 wrap-anywhere">{label}</span>
            {card.mark && <span className={`ml-auto flex shrink-0 size-5 items-center justify-center rounded-full ${added
                ? 'text-[var(--success-ink)] bg-[var(--success)]/15' : 'text-[var(--warning-ink)] bg-[var(--warning)]/15'}`}>
                <Marker size={12} aria-hidden="true" /><span className="sr-only">{change}</span>
            </span>}
        </>
    );
    if (!card.mark || !onFilter) return (
        <span title={label} className={`${base} border-[var(--border-default)] text-[var(--text-secondary)] bg-[var(--bg-card)]`}>{inner}</span>
    );
    return (
        <button type="button" aria-pressed={selected} title={t('automation_canvas.version_step', 'Show changes to {step}', { step: label })}
            onClick={() => onFilter(card.id)}
            className={`${base} font-medium text-[var(--text-primary)] hover:border-[var(--accent-primary)] ${selected
                ? 'border-[var(--accent-primary)] ring-1 ring-[var(--accent-primary)]'
                : added ? 'border-[var(--success)]/45 bg-[var(--success)]/5' : 'border-[var(--warning)]/45 bg-[var(--warning)]/5'}`}>
            {inner}
        </button>
    );
}

/** A step index, not connectors inferred from array order. The full graph opens on demand. */
export default function VersionMiniCanvas({ definition, added, changed, selected, onFilter }: Props) {
    const { t } = useTranslation();
    const [expanded, setExpanded] = useState(false);
    const cards = miniCards(definition, added, changed, t);
    if (!cards.length) return null;
    const shown = expanded ? cards : cards.slice(0, 8);
    const Toggle = expanded ? ChevronUp : ChevronDown;
    return (
        <div data-testid="version-mini-canvas" className="@container/minicanvas">
            <ol className="grid gap-2 grid-cols-2 @[620px]/minicanvas:grid-cols-3 @[820px]/minicanvas:grid-cols-4"
                aria-label={t('automation_canvas.version_index', 'Steps in this version')}>
                {shown.map(card => (
                    <li key={card.id} data-mark={card.mark ?? undefined}>
                        <StepTile card={card} selected={selected === card.id} onFilter={onFilter} />
                    </li>
                ))}
            </ol>
            {cards.length > 8 && (
                <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
                    className="inline-flex items-center gap-1 mt-2 py-1 text-[var(--text-secondary)] text-xs font-medium hover:underline">
                    <Toggle size={14} />{expanded ? t('automation_canvas.version_less_steps', 'Show fewer steps')
                        : t('automation_canvas.version_all_steps', 'Show all {count} steps', { count: cards.length })}
                </button>
            )}
        </div>
    );
}
