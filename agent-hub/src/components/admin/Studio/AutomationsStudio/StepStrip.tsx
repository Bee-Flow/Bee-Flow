import {
    Bell, ClipboardList, Code2, Database, FileInput, FileOutput, FileText, Flag, Filter, GitBranch, Globe, ListTree,
    Pause, Plug, Presentation, Repeat, ShieldCheck, ShieldQuestion, Sparkles, Table2, Zap,
} from 'lucide-react';
import { Fragment, type ComponentType } from 'react';
import { useTranslation } from '@/hooks/useTranslation';
import IntegrationLogo from '@/components/automation/Builder/flow/nodes/IntegrationLogo';
import { StepIcon } from '@/components/automation/Builder/flow/stepIcons';
import { FAMILY_TILE } from '@/components/automation/Builder/flow/ribbon/ribbonCategories';
import { flowSummaryOf, stripModelOf, type AutomationRecord } from './overviewModel';
import { TONE_CLASSES, triggerGlyphKeyOf, triggerToneOf } from './triggerTone';
import { TRIGGER_ICONS } from '@/components/automation/Builder/flow/triggerIcons';

const Logo = IntegrationLogo;
const Icon = StepIcon;

type IconType = ComponentType<{ size?: number; className?: string; 'aria-hidden'?: boolean }>;

const FAMILY_ICON: Record<string, IconType> = {
    trigger: Zap, ai: Sparkles, app: Plug, branch: GitBranch, loop: Repeat, data: Database, pause: Pause, guard: ShieldCheck, end: Flag,
};

const STEP_GLYPH: Record<string, IconType> = {
    http_request: Globe, filter: Filter, flatten: ListTree, code: Code2, datatable: Table2,
    notification: Bell, notify: Bell, form_page: ClipboardList, approval: ShieldQuestion,
    read_table: FileInput, table: Table2, write_table: FileOutput, generate_document: FileText, fill_document: FileText,
    presentation: Presentation, slide: Presentation,
};

interface Chip {
    key: string;
    type: string;
    family: string;
    kind?: string;
    provider?: string | null;
    icon?: string | null;
    app?: string | null;
    action?: string | null;
    label: string;
}

function Glyph({ chip, size, automation }: { chip: Chip; size: number; automation: AutomationRecord }) {
    if (chip.type === 'trigger') {
        const Fallback = TRIGGER_ICONS[triggerGlyphKeyOf(automation)];
        const fallback = <Fallback size={size} aria-hidden />;
        return chip.provider ? <Logo integrationId={chip.provider} size={size} fallback={fallback} /> : fallback;
    }
    const Fallback = STEP_GLYPH[chip.type] || FAMILY_ICON[chip.family] || Zap;
    const fallback = <Fallback size={size} aria-hidden />;
    if (chip.icon) return <Icon name={chip.icon} size={size} fallback={fallback} />;
    if (chip.type === 'integration_action' && (chip.app || chip.action)) {
        return <Logo integrationId={chip.app || undefined} tool={chip.action || undefined} size={size} fallback={fallback} />;
    }
    return fallback;
}

// A step chip wears its family's colour (the builder palette's own tiles),
// the trigger chip its trigger tone; a family without a tile stays neutral.
const NEUTRAL_CHIP = 'bg-[var(--bg-secondary)] text-[var(--text-secondary)]';

/**
 * "What is in it", in one row: the trigger and the first few steps as tiny
 * icon chips, in order, with a "+N" for the rest. Each chip names itself on
 * hover; the whole strip reads as one sentence to a screen reader. The chips
 * carry the builder's step-family colours, so "AI, then a branch, then a
 * table" reads as a colour rhythm, not a row of identical grey circles.
 */
export default function StepStrip({ automation, small = false }: { automation: AutomationRecord; small?: boolean }) {
    const { t } = useTranslation();
    const { chips, more, empty } = stripModelOf(automation, t, small ? 4 : 5) as { chips: Chip[]; more: number; empty: boolean };
    const triggerTile = TONE_CLASSES[triggerToneOf(automation)].tile;
    const px = small ? 14 : 16;
    const box = small ? 'size-7' : 'size-7 @[19rem]/card:size-8';
    const connector = <span aria-hidden="true" className="h-px flex-1 min-w-0 max-w-6 bg-[var(--text-tertiary)]/50" />;
    const summary = empty ? t('studio_misc.overview.no_steps', 'No steps yet') : flowSummaryOf(automation, t);
    return (
        <span
            role="img"
            aria-label={summary}
            title={summary}
            data-testid="overview-step-strip"
            className={`flex items-center justify-center min-w-0 overflow-hidden rounded-lg border border-[var(--border-default)]/70 bg-[var(--bg-tertiary)]/40 [background-image:radial-gradient(var(--border-default)_0.75px,transparent_0.85px)] [background-size:10px_10px] ${small ? 'p-2' : 'px-2 py-2.5 @[19rem]/card:p-3'}`}
        >
            {empty ? <span className="py-1.5 text-xs text-[var(--text-secondary)]">{summary}</span> : chips.map((chip, i) => (
                <Fragment key={chip.key}>
                    {i > 0 && connector}
                    <span className={`${box} min-w-6 rounded-lg bg-[var(--bg-card)] shadow-xs ring-1 ring-[var(--border-default)]`}>
                        <span
                            title={chip.label}
                            data-testid="overview-step-chip"
                            data-family={chip.family}
                            className={`flex size-full items-center justify-center rounded-lg border-2 border-[var(--bg-card)] ${chip.type === 'trigger' ? triggerTile : FAMILY_TILE[chip.family] || NEUTRAL_CHIP}`}
                        >
                            <Glyph chip={chip} size={px} automation={automation} />
                        </span>
                    </span>
                </Fragment>
            ))}
            {more > 0 && (
                <>
                    {connector}
                    <span className={`inline-flex ${box} min-w-fit px-1 items-center justify-center rounded-lg bg-[var(--bg-card)] shadow-xs ring-1 ring-[var(--border-default)] text-xs font-medium tabular-nums text-[var(--text-secondary)]`} data-testid="overview-step-more">+{more}</span>
                </>
            )}
        </span>
    );
}
