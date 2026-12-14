import LibraryLoadFailed from '@/components/automation/LibraryLoadFailed';
import { ChevronDown, ChevronRight, Package, Plus } from 'lucide-react';
import { useState } from 'react';
import useAdjustOnChange from '@/hooks/useAdjustOnChange';
import { useTranslation } from '@/hooks/useTranslation';
import scopedStorage from '@/utils/scopedStorage';
import StepRow from './StepRow';
import type { StepRowData } from './StepRow';
import { logger } from '@/utils/logger';

const OPEN_KEY = 'automationBlocksOpen';

export interface BuildingBlocksGroupProps {
    /** The building blocks to list, already narrowed by the list's filter box. */
    steps: StepRowData[];
    loading?: boolean;
    onRetry?: () => unknown;
    /** The filter box has text: an empty group then hides, a matching one opens. */
    filtering?: boolean;
    /** Open regardless of the stored choice (a building block is being edited). */
    forceOpen?: boolean;
    /** Drawn at the top of the list instead of below it: no rule above. */
    leading?: boolean;
    selectedId?: string | null;
    onOpen: (id: string) => void;
    onOpenRuns?: ((id: string) => void) | null;
    onDelete?: ((step: StepRowData) => void) | null;
    /** Offered in the empty group. */
    onCreate?: (() => void) | null;
}

/**
 * "Building blocks · n": the reusable Steps, in the same list as the
 * automations, below them and their folders (owner, 2026-09-28; they used to
 * have a tab of their own). Collapsible like a folder; whether it is open is
 * per user, per browser, and it starts open so nobody has to find it.
 */
export default function BuildingBlocksGroup(props: BuildingBlocksGroupProps) {
    const { steps, filtering, forceOpen, leading } = props;
    const { t } = useTranslation();
    const [stored, setStored] = useState<boolean>(() => scopedStorage.getJSON<boolean>(OPEN_KEY, true) !== false);
    const [foldedResults, setFoldedResults] = useState(false);
    useAdjustOnChange([filtering, forceOpen, steps.length], () => setFoldedResults(false));
    const temporary = filtering || forceOpen;
    const toggle = () => {
        if (temporary) {
            setFoldedResults(prev => !prev);
            return;
        }
        setStored((prev) => {
            const next = !prev;
            try { scopedStorage.setJSON(OPEN_KEY, next); } catch (err) { logger.debug('storage best-effort', err); }
            return next;
        });
    };

    // While searching, a group without matches is noise (the folders do the same).
    if (filtering && steps.length === 0 && !props.onRetry) return null;
    const open = temporary ? !foldedResults : stored;

    return (
        <div className={leading ? 'mb-1' : 'mt-2 border-t border-[var(--border-default)] pt-1'} data-testid="automation-blocks">
            <button
                type="button"
                onClick={toggle}
                aria-expanded={open}
                data-tour="automation-building-blocks"
                className="flex items-center gap-1 w-full text-left px-1.5 py-2.5 rounded-md text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] transition"
            >
                {open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
                <Package size={15} aria-hidden="true" />
                <span className="flex-1 truncate">{t('automations.library.buildingBlocks', 'Building blocks')}</span>
                {!props.onRetry && <span className="text-xs shrink-0">{steps.length}</span>}
            </button>
            {props.onRetry && (
                <LibraryLoadFailed onRetry={props.onRetry} message={t('automation_library.blocks_failed', 'Could not load building blocks.')} />
            )}
            {open && <GroupBody {...props} />}
        </div>
    );
}

/** The rows, or what to say while there are none. */
function GroupBody({ steps, loading, onRetry, selectedId, onOpen, onOpenRuns, onDelete, onCreate }: BuildingBlocksGroupProps) {
    const { t } = useTranslation();
    return (
        <div className="ml-3 border-l border-[var(--border-default)] pl-1">
            {loading && steps.length === 0 && (
                <div className="text-xs text-[var(--text-secondary)] px-2 py-1">{t('automations.library.loading', 'Loading…')}</div>
            )}
            {!loading && !onRetry && steps.length === 0 && (
                <div className="px-2 py-1.5">
                    <p className="m-0 text-xs leading-snug text-[var(--text-secondary)]">
                        {t('automations.library.blocksEmpty', 'No building blocks yet. A building block is a step you build once and reuse in any automation.')}
                    </p>
                    {onCreate && (
                        <button
                            type="button"
                            onClick={onCreate}
                            className="mt-1 inline-flex items-center gap-1 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition"
                        >
                            <Plus size={15} aria-hidden="true" />
                            {t('automations.library.newBlock', 'New building block')}
                        </button>
                    )}
                </div>
            )}
            {steps.map((s) => (
                <StepRow
                    key={s.id}
                    step={s}
                    selected={!!selectedId && selectedId === s.id}
                    onOpen={onOpen}
                    onOpenRuns={onOpenRuns}
                    onDelete={onDelete}
                />
            ))}
        </div>
    );
}
