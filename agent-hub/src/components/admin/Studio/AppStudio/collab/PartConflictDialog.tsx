import { useState } from 'react';
import useTranslation from '@/hooks/useTranslation';
import type { TranslateFn } from '@/hooks/useTranslation';
import Modal from '@/components/shared/Modal';
import type { BuildPerson } from './collabApi';
import { partText } from './partText';
import type { OpenConflict } from './partSession';
import { screenChanges } from './screenMerge';
import type { AppDefinition } from '../inspector/appDefinition';

interface PartConflictDialogProps {
    conflicts: OpenConflict[];
    definition: AppDefinition | null;
    people: BuildPerson[];
    onResolve: (part: string, keep: 'theirs' | 'mine') => void;
    onDismiss: () => void;
}

/**
 * The parts of the app someone else saved while this tab changed them too: one row per screen or
 * action, with what each version changed (the components added, removed and changed, by name) and
 * a choice per part. Changes to different components of one screen were merged already; these
 * touch the same ones. "Keep mine" first says what of the other person's work it replaces. Every
 * other part of the save went through already. Dismissing decides nothing: the part comes back
 * with the next save.
 */
export default function PartConflictDialog({ conflicts, definition, people, onResolve, onDismiss }: PartConflictDialogProps) {
    const { t } = useTranslation();
    const [confirming, setConfirming] = useState<string | null>(null);
    const nameOf = (userId: string | null): string => {
        const p = userId ? people.find((x) => x.userId === userId) : null;
        return p?.name || p?.email || t('studio_builders.someone', 'someone else');
    };
    const resolve = (part: string, keep: 'theirs' | 'mine') => { setConfirming(null); onResolve(part, keep); };
    return (
        <Modal
            open={conflicts.length > 0}
            onClose={onDismiss}
            title={t('studio_builders.conflict_title', 'Someone else changed this too')}
            description={t('studio_builders.conflict_desc', 'Your other changes are saved. Choose per part which version stays.')}
            size="md"
        >
            <ul className="flex flex-col gap-2" aria-label={t('studio_builders.conflict_list', 'Parts changed by someone else')}>
                {conflicts.map((c) => {
                    const theirs = changesText(c.base, c.content, t);
                    return (
                        <li key={c.part} className="flex flex-col gap-2 rounded-lg border border-[var(--border-default)] px-3 py-2">
                            {/* The name and who changed it take the card's whole width, the choice goes under it:
                                beside two buttons the name had what the buttons left over, and was cut off. */}
                            <div className="flex flex-col gap-2">
                                <div className="min-w-0">
                                    <div className="break-words text-sm font-medium text-[var(--text-primary)]">{partText(c.part, definition, [], t)}</div>
                                    <div className="text-xs text-[var(--text-secondary)]">
                                        {t('studio_builders.conflict_by', 'Changed by {name}', { name: nameOf(c.by) })}
                                    </div>
                                </div>
                                {confirming === c.part ? null : (
                                    <div className="flex flex-wrap justify-end gap-2">
                                        <button type="button" onClick={() => resolve(c.part, 'theirs')} className={SECONDARY}>
                                            {t('studio_builders.use_theirs', 'Use theirs')}
                                        </button>
                                        <button type="button" onClick={() => setConfirming(c.part)} className={PRIMARY}>
                                            {t('studio_builders.keep_mine', 'Keep mine')}
                                        </button>
                                    </div>
                                )}
                            </div>
                            <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-xs text-[var(--text-secondary)]">
                                <dt className="text-[var(--text-tertiary)]">{t('studio_builders.conflict_theirs', '{name}:', { name: nameOf(c.by) })}</dt>
                                <dd>{theirs}</dd>
                                <dt className="text-[var(--text-tertiary)]">{t('studio_builders.conflict_mine', 'You:')}</dt>
                                <dd>{changesText(c.base, c.mine, t)}</dd>
                            </dl>
                            {confirming === c.part ? (
                                <div className="flex flex-col gap-2 text-xs text-[var(--text-primary)]" role="alert">
                                    <p>{t('studio_builders.keep_mine_replaces', 'Keeping yours replaces what {name} did here: {what}', { name: nameOf(c.by), what: theirs })}</p>
                                    <div className="flex justify-end gap-2">
                                        <button type="button" onClick={() => setConfirming(null)} className={SECONDARY}>
                                            {t('studio_builders.back', 'Back')}
                                        </button>
                                        <button type="button" onClick={() => resolve(c.part, 'mine')} className={PRIMARY}>
                                            {t('studio_builders.keep_mine_replace', 'Replace theirs with mine')}
                                        </button>
                                    </div>
                                </div>
                            ) : null}
                        </li>
                    );
                })}
            </ul>
        </Modal>
    );
}

const SECONDARY = 'rounded-lg px-3 py-1.5 text-sm hover:bg-[var(--bg-card-hover)] [color:var(--text-primary)]! [background:var(--bg-tertiary)]!';
const PRIMARY = 'rounded-lg px-3 py-1.5 text-sm font-medium transition-opacity hover:opacity-90 bg-[var(--accent-primary)] text-[var(--accent-primary-fg)]';

/** What one version did to the part, by the names of the components; the whole part when it is not a screen. */
function changesText(base: unknown, side: unknown, t: TranslateFn): string {
    if (side === null || side === undefined) return t('studio_builders.changes_removed_part', 'removed it');
    const changes = base === undefined ? null : screenChanges(base, side);
    if (!changes) return t('studio_builders.changes_whole', 'changed it');
    const said: string[] = [];
    if (changes.added.length) said.push(t('studio_builders.changes_added', 'added {names}', { names: changes.added.join(', ') }));
    if (changes.removed.length) said.push(t('studio_builders.changes_removed', 'removed {names}', { names: changes.removed.join(', ') }));
    if (changes.changed.length) said.push(t('studio_builders.changes_changed', 'changed {names}', { names: changes.changed.join(', ') }));
    return said.length ? said.join('; ') : t('studio_builders.changes_none', 'nothing that shows');
}
