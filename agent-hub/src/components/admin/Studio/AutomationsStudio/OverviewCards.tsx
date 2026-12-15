import { ChevronRight, Folder, FolderOpen, Layers3, UsersRound } from 'lucide-react';
import { useMemo, useState } from 'react';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';
import { folderSectionsOf, type FolderSection } from './folderSections';
import { NO_FOLDER, folderLabel, isFailing, stepCountOf, stepSummaryOf, triggerTextOf, type AutomationRecord, type RunIdSet } from './overviewModel';
import { RunHistory, StatusBadge, TriggerTile, titleOf, useRowMenu } from './OverviewBits';
import StepStrip from './StepStrip';
import { CardBatch } from './AutomationsOverview/OverviewPages';
import type { OverviewSession } from './AutomationsOverview/useOverviewSession';
import { cardStatusOf } from './cardStatus';
import { triggerToneOf } from './triggerTone';
import { useLocaleFormat } from '@/hooks/useLocaleFormat';
import { useTranslation } from '@/hooks/useTranslation';
import { roleLabel } from './automationStatus';
import type { CardProps, RowPropsFn } from './AutomationsOverview.types';
import type { TreeFolder } from '@/components/automation/folderTree';

/**
 * The cards view of "All automations": a gallery, optionally grouped into the sidebar's
 * folders. Each folder is a section with a sticky
 * header (its path, its count) that folds away, so forty automations read as
 * five shelves rather than one wall of cards.
 */

// The card grid: as many columns as fit at 17rem, by the overview's own
// width. auto-fill keeps empty tracks, so three automations stay card-sized.
const GRID = 'grid grid-cols-[repeat(auto-fill,minmax(min(17rem,100%),1fr))] gap-3 @[60rem]/overview:gap-4';

interface CardsViewProps {
    batches?: OverviewSession['batches'];
    rows: AutomationRecord[];
    folders?: readonly TreeFolder[] | null;
    rowProps?: RowPropsFn | null;
    activeRunIds?: RunIdSet | null;
    column: string;
    grouped?: boolean;
    filtering?: boolean;
}

export function CardsView({ rows, batches, folders, rowProps, activeRunIds, column, filtering = false, grouped = true }: CardsViewProps) {
    const { t } = useTranslation();
    const sections = useMemo(() => grouped ? folderSectionsOf(rows, folders) : null, [rows, folders, grouped]);
    const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set());
    const [foldedResults, setFoldedResults] = useState<ReadonlySet<string>>(() => new Set());
    useAdjustOnChange([filtering], () => setFoldedResults(new Set()));
    const closed = filtering ? foldedResults : folded;
    const setClosed = filtering ? setFoldedResults : setFolded;
    const toggle = (id: string) => setClosed((cur) => {
        const next = new Set(cur);
        if (next.has(id)) next.delete(id); else next.add(id);
        return next;
    });
    const cards = (list: AutomationRecord[]) => list.map(a => (
        <Card
            key={a.id}
            automation={a}
            props={rowProps?.(a)}
            liveRunning={!!activeRunIds?.has?.(a.id)}
            folderPath={!grouped && folders && a.folderId ? folderLabel(folders, a.folderId) : undefined}
        />
    ));
    if (!sections) {
        return <div className={`${column} ${GRID} p-4 @[55rem]/overview:px-6 @[55rem]/overview:py-5`} data-testid="automations-overview-cards">{cards(rows)}</div>;
    }
    return (
        <div className={`${column} px-4 pb-4 @[55rem]/overview:px-6`} data-testid="automations-overview-cards">
            {sections.map(s => (
                <section key={s.id} data-testid="overview-folder-section" data-folder={s.id} aria-label={sectionName(s, t)}>
                    <SectionHeader section={s} open={!closed.has(s.id)} onToggle={() => toggle(s.id)} />
                    {!closed.has(s.id) && (
                        <div className={GRID}>
                            <CardBatch batches={batches} section={`gallery:${s.id}`} rows={s.rows}>{cards}</CardBatch>
                        </div>
                    )}
                </section>
            ))}
        </div>
    );
}

function sectionName(s: FolderSection, t: ((k: string, en: string) => string) | null) {
    if (s.id === NO_FOLDER) return t ? t('studio_misc.overview.no_folder', 'No folder') : 'No folder';
    return s.path || (t ? t('studio_misc.overview.untitled_folder', 'Untitled folder') : 'Untitled folder');
}

function SectionHeader({ section: s, open, onToggle }: { section: FolderSection; open: boolean; onToggle: () => void }) {
    const { t } = useTranslation();
    const name = sectionName(s, t);
    // "Finance / Invoices": the parents quiet, the folder itself in full ink.
    const cut = s.id === NO_FOLDER ? -1 : name.lastIndexOf(' / ');
    const parents = cut > 0 ? name.slice(0, cut + 3) : '';
    const leaf = cut > 0 ? name.slice(cut + 3) : name;
    const Icon = s.id === NO_FOLDER ? null : open ? FolderOpen : Folder;
    return (
        <h2 className="sticky top-0 z-[1] m-0 bg-[var(--bg-primary)] pt-4 pb-2">
            <button
                type="button"
                onClick={onToggle}
                aria-expanded={open}
                data-testid="overview-folder-header"
                className="group/fh flex items-center gap-2 w-full min-w-0 text-left rounded-md px-1 py-1 hover:bg-[var(--bg-tertiary)] transition"
            >
                <ChevronRight size={14} aria-hidden="true" className={`shrink-0 text-[var(--text-tertiary)] transition-transform ${open ? 'rotate-90' : ''}`} />
                {Icon && <Icon size={15} aria-hidden="true" className="shrink-0 text-[var(--text-tertiary)]" />}
                <span className="min-w-0 truncate text-[13px] font-semibold text-[var(--text-primary)]">
                    {parents && <span className="font-normal text-[var(--text-tertiary)]">{parents}</span>}
                    {leaf}
                </span>
                <span className="shrink-0 rounded-full bg-[var(--bg-tertiary)] px-1.5 text-xs tabular-nums text-[var(--text-tertiary)]">{s.rows.length}</span>
                <span className="flex-1 border-t border-[var(--border-subtle,var(--border-default))] ml-1" aria-hidden="true" />
            </button>
        </h2>
    );
}

function StepCount({ automation }: { automation: AutomationRecord }) {
    const { t } = useTranslation();
    const count = stepCountOf(automation);
    return (
        <span className="inline-flex items-center gap-1 text-xs text-[var(--text-secondary)] shrink-0">
            {count !== null && <>
                <Layers3 size={13} aria-hidden="true" />
                {count === 1 ? t('automations.templates.oneStep', '1 step') : t('automations.templates.steps', '{count} steps', { count })}
            </>}
        </span>
    );
}

export function Card({ automation: a, props, liveRunning, compact = false, hideLifecycle = false, folderPath }: CardProps) {
    const { t } = useTranslation();
    const format = useLocaleFormat();
    const { onContextMenu, kebab, menu, actions } = useRowMenu(props);
    const role = roleLabel(actions.role, t);
    const trigger = triggerTextOf(a, t);
    const next = a.isActive ? format.dateTime(a.nextRunAt) : '';
    const subtitle = next ? t('studio_misc.overview.next_at', 'Next {when}', { when: next }) : trigger;
    const ownDescription = a.description?.trim();
    const description = !compact && (ownDescription || stepSummaryOf(a, t));
    const updated = actions.role !== 'run' && cardStatusOf(a, liveRunning).outcome === null ? a.updatedAt || a.createdAt : null;
    const age = updated ? format.relative(updated) : '';
    const title = titleOf(a, t);
    const failing = !liveRunning && isFailing(a);
    return (
        <article
            data-testid="automations-overview-card"
            data-automation-id={a.id}
            data-tone={triggerToneOf(a)}
            onContextMenu={onContextMenu}
            className={`@container/card relative flex flex-col min-w-0 rounded-2xl border bg-[var(--bg-card)] shadow-xs transition-[box-shadow,border-color] hover:shadow-md hover:border-[var(--text-tertiary)] ${
                failing ? 'border-[var(--error)]/60' : 'border-[var(--border-default)]'
            } ${props?.selected ? 'ring-2 ring-[var(--accent-primary)]' : ''}`}
        >
            <button
                type="button"
                data-overview-action="open"
                onClick={props?.onSelect}
                className={`flex flex-col flex-1 min-w-0 gap-2.5 @[20rem]/card:gap-3 text-left rounded-xl focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)] ${compact ? 'p-3' : 'p-4 pb-3'}`}
            >
                <span className="flex items-start gap-2.5 w-full">
                    <span aria-hidden="true"><TriggerTile automation={a} size={compact ? 'md' : 'lg'} /></span>
                    <span className="flex-1 min-w-0">
                        <span className={`pr-8 font-semibold leading-5 text-[var(--text-primary)] line-clamp-2 [overflow-wrap:anywhere] ${compact ? 'text-sm' : 'text-[15px]'}`} title={title}>{title}</span>
                        <span className="mt-0.5 flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                            <span className="truncate" title={next ? `${trigger} · ${subtitle}` : trigger}>{subtitle}</span>
                            {folderPath && (
                                <span className="inline-flex items-center gap-1 max-w-[46%] min-w-0" title={folderPath}>
                                    <Folder size={12} className="shrink-0" aria-hidden="true" />
                                    <span className="truncate">{folderPath}</span>
                                </span>
                            )}
                            {role && <UsersRound role="img" aria-label={role} size={14} className="shrink-0"><title>{role}</title></UsersRound>}
                        </span>
                    </span>
                </span>
                {description && (
                    <span className="line-clamp-2 [overflow-wrap:anywhere] text-[13px] leading-[1.4] text-[var(--text-secondary)]" title={description}>{description}</span>
                )}
                <span className="mt-auto w-full" aria-hidden={!!description && !ownDescription || undefined}>
                    <StepStrip automation={a} small={compact} />
                </span>
            </button>
            {kebab && <span className="absolute right-2 top-2">{kebab}</span>}
            <div className={`flex items-center justify-between gap-2 min-w-0 min-h-10 pb-2 ${compact ? 'px-3' : 'px-4'}`}>
                {!hideLifecycle || a.pendingChanges ? <StatusBadge automation={a} /> : <StepCount automation={a} />}
                {age ? (
                    <span className="text-xs text-[var(--text-secondary)] truncate" title={format.dateTime(updated)}>
                        {t('automation_library.updated', 'Updated {when}', { when: age })}
                    </span>
                ) : <RunHistory automation={a} liveRunning={liveRunning} onOpenRuns={actions.onOpenRuns} />}
            </div>
            {menu}
        </article>
    );
}
