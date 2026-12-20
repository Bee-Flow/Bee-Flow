import { useRef, useState, type ComponentProps } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useTranslation } from '@/hooks/useTranslation';
import { canJoinFirstRead } from '@/shared/automation/parallelRead.mts';
import LoopBodyEditor from '@/components/automation/Builder/mapping/LoopBodyEditor';
import type { UpstreamNode } from '@/components/automation/Builder/mapping/upstream/upstream.types';
import AccordionSection from '../../AccordionSection';
import { inputClass } from '../formPrimitives';
import type { StepEditorProps } from '../collectionEditors';

type BodyProps = Omit<ComponentProps<typeof LoopBodyEditor>, 'loopStep' | 'onChange' | 'outerGroups'>;
type Props = BodyProps & StepEditorProps & { id: string, embedded: boolean };
type Branches = UpstreamNode[][];

function joinHint(first: boolean, enabled: boolean, strict: boolean, t: ReturnType<typeof useTranslation>['t']) {
    if (first && !enabled) return t('automation_parallel.restricted', 'To use the first response, add one active HTTP GET in each of at least two branches. Turn off pagination, per-item runs and table storage.');
    if (first) return t('automation_parallel.early', 'Each endpoint gets one attempt. The first accepted response stops the other reads. HTTP 200–299 is accepted unless you set different status codes. The group fails if every request fails.');
    if (strict) return t('automation_parallel.strict', 'If a branch fails or times out, the others finish. The group then fails once. Completed work is kept.');
    return t('automation_parallel.partial', 'If a branch fails or times out, the others finish. The run continues with a status and result or error for each branch.');
}

function JoinOptions({ draft, set, embedded, id }: Pick<Props, 'draft' | 'set' | 'embedded' | 'id'>) {
    const { t } = useTranslation();
    const first = draft.joinMode === 'firstSuccess';
    const enabled = canJoinFirstRead(draft.branches);
    const strict = draft.failOnAnyBranchError === true;
    return (
        <div className="space-y-2 text-xs">
            <label className="block space-y-1">
                <span>{t('automation_parallel.join', 'Continue after')}</span>
                <select className={inputClass()} value={draft.joinMode} onChange={e => set('joinMode', e.target.value)}>
                    <option value="all">{t('automation_parallel.all', 'All branches finish')}</option>
                    <option value="firstSuccess" disabled={!enabled}>{t('automation_parallel.first', 'First accepted HTTP response')}</option>
                </select>
            </label>
            {!first && !enabled && (
                <p className="text-[var(--text-tertiary)]">{joinHint(true, false, false, t)}</p>
            )}
            {!first && (
                <label className="flex items-start gap-2">
                    <input type="checkbox" checked={strict} onChange={e => set('failOnAnyBranchError', e.target.checked)} />
                    {t('automation_parallel.group_failure', 'Fail the group if any branch fails')}
                </label>
            )}
            <p className={first && !enabled ? 'text-[var(--error-ink)]' : 'text-[var(--text-secondary)]'}>
                {joinHint(first, enabled, strict, t)}
            </p>
            {!embedded && (first || strict) && (
                <p className="text-[var(--text-secondary)]">
                    {t('automation_parallel.recover', 'Connect the On error port on the canvas to handle a group failure.')}
                </p>
            )}
            <p className="text-[var(--text-tertiary)]">
                {t('automation_parallel.result', 'Use the result in the next step')}
                <code className="block break-all select-all text-[var(--text-secondary)]">
                    {first ? `steps.${id}.output.winner.output` : `steps.${id}.output.branches[0].output`}
                </code>
            </p>
        </div>
    );
}

const button = 'rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)] disabled:opacity-30';

export function ParallelFields({ draft, set, id, embedded, groups, errorSections, ...bodyProps }: Props) {
    const { t } = useTranslation();
    const branches: Branches = Array.isArray(draft.branches) ? draft.branches : [];
    // Branches are bare arrays in the wire format. Keep stable editor keys
    // locally so moving a branch also moves its open form and focus.
    const [keys, setKeys] = useState<number[]>([]);
    const nextKey = useRef(0);
    const rows = branches.map((branch, index) => ({ key: keys[index] ?? -index - 1, branch }));
    const reorder = (next: typeof rows) => {
        setKeys(next.map(row => row.key));
        set('branches', next.map(row => row.branch));
    };
    const move = (from: number, to: number) => {
        const next = rows.slice();
        [next[from], next[to]] = [next[to], next[from]];
        reorder(next);
    };
    return (
        <AccordionSection stepType="parallel" sectionKey="config" title={t('automation_parallel.title', 'Parallel branches')} defaultOpen forceOpen={errorSections?.has('config')}>
            <p className="text-xs text-[var(--text-secondary)]">
                {t('automation_parallel.order', 'Branches start together. Within a branch, steps run from top to bottom. Each branch returns its last result. Moving a branch changes its result index.')}
            </p>
            {rows.map(({ key, branch }, index) => {
                const number = index + 1;
                const name = t('automation_parallel.branch', 'Branch {number}', { number });
                const update = (steps: UpstreamNode[]) => set('branches', (before: Branches) => before.map((b, i) => i === index ? steps : b));
                return (
                    <section key={key} aria-label={name} className="space-y-2 rounded-md border border-[var(--border-default)] p-2">
                        <div className="flex items-center gap-1">
                            <h4 className="flex-1 text-xs font-medium">{name}</h4>
                            <button type="button" className={button} disabled={!index} aria-label={t('automation_parallel.up', 'Move branch {number} up', { number })} onClick={() => move(index, index - 1)}><ArrowUp size={13} /></button>
                            <button type="button" className={button} disabled={number === rows.length} aria-label={t('automation_parallel.down', 'Move branch {number} down', { number })} onClick={() => move(index, index + 1)}><ArrowDown size={13} /></button>
                            <button type="button" className={button} disabled={rows.length <= 2} aria-label={t('automation_parallel.remove', 'Remove branch {number}', { number })} onClick={() => reorder(rows.filter(row => row.key !== key))}><Trash2 size={13} /></button>
                        </div>
                        <LoopBodyEditor {...bodyProps} loopStep={{ id, type: 'parallel', body: branch }} outerGroups={groups} onChange={update} />
                    </section>
                );
            })}
            <button type="button" className="flex items-center gap-1 text-xs font-medium text-[var(--accent)]" onClick={() => reorder([...rows, { branch: [], key: ++nextKey.current }])}>
                <Plus size={14} /> {t('automation_parallel.add', 'Add branch')}
            </button>
            <JoinOptions draft={draft} set={set} embedded={embedded} id={id} />
        </AccordionSection>
    );
}
