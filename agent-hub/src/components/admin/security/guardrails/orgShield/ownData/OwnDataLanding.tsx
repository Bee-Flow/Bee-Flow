import { ArrowRight, Plus } from 'lucide-react';
import { useId, useState } from 'react';

import type { TranslateFn } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, FOCUS_RING, TEXT_MD, TEXT_SM, TEXT_XS } from '@/ui/cx';
import { TextField } from '@/ui/fields';
import OwnDataIntro, { SectionLabel } from './OwnDataIntro';
import type { CustomDataType } from './ownDataModel';
import { LIMITS } from './ownDataModel';
import type { Starter, StarterId } from './starters';
import { STARTERS, starterPlaceholder } from './starters';
import { Card } from './ui';

/**
 * "Your own data" before the org has any: four examples that open the wizard
 * already filled in, and a sentence field that opens it with the admin's own
 * description. Both only open the wizard; nothing is added, sent or saved
 * from here.
 */

function StarterTile({
    starter, placeholder, disabled, onPick, t,
}: { starter: Starter; placeholder: string | null; disabled: boolean; onPick: () => void; t: TranslateFn }) {
    const id = useId();
    const { Icon } = starter;
    return (
        <button
            type="button"
            disabled={disabled}
            onClick={onPick}
            // The name is the title alone, so "Project code names" is what a
            // screen reader (and a test) finds; the hint and example describe it.
            aria-labelledby={`${id}-title`}
            aria-describedby={`${id}-desc`}
            className={cx(
                'flex flex-col gap-2 p-4 rounded-[var(--ui-radius-lg)] border text-left cursor-pointer bg-[var(--ui-bg-surface)] border-[var(--ui-border)]',
                'enabled:hover:border-[var(--ui-border-strong)] enabled:hover:bg-[var(--ui-bg-subtle)] disabled:opacity-50 disabled:cursor-not-allowed',
                FOCUS_RING,
                starter.open && 'border-dashed',
            )}
        >
            <span id={`${id}-title`} className={cx('flex items-center gap-2 font-semibold text-[var(--ui-text)]', TEXT_MD)}>
                <Icon className="size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" />
                {t(...starter.label)}
            </span>
            <span id={`${id}-desc`} className="flex flex-col gap-2">
                <span className={cx('text-[var(--ui-text-muted)]', TEXT_SM)}>{t(...starter.hint)}</span>
                {/* The spaces keep the description readable as one sentence;
                    between flex items they take no room. */}
                {' '}
                {starter.example && (
                    <span className={cx('flex items-center gap-1.5 flex-wrap font-mono text-[var(--ui-text-muted)]', TEXT_XS)}>
                        <span>{t(...starter.example)}</span>
                        {placeholder && (
                            <>
                                {' '}
                                <ArrowRight className="size-3 shrink-0" aria-hidden="true" />
                                <span className="sr-only">{t('shield_data.starter_becomes', 'becomes')}</span>
                                {' '}
                                <span className="font-semibold text-[var(--info-ink)]">{placeholder}</span>
                            </>
                        )}
                    </span>
                )}
            </span>
        </button>
    );
}

/** "Or describe it": a sentence that becomes the new type's description. */
function DescribeRow({ disabled, onCreate, t }: { disabled: boolean; onCreate: (text: string) => void; t: TranslateFn }) {
    const id = useId();
    const [text, setText] = useState('');
    const ready = !disabled && text.trim() !== '';
    const submit = () => { if (ready) onCreate(text); };
    return (
        <div className="flex flex-col gap-2">
            <SectionLabel htmlFor={id}>{t('shield_data.describe_label', 'Or describe it')}</SectionLabel>
            <div className="flex gap-2 flex-wrap @min-[480px]/pane:flex-nowrap">
                <TextField
                    id={id}
                    type="text"
                    value={text}
                    disabled={disabled}
                    maxLength={LIMITS.description}
                    onChange={e => setText(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } }}
                    placeholder={t('shield_data.describe_placeholder', 'e.g. Our customer numbers start with KC- followed by four digits')}
                    className="flex-1"
                />
                <Button variant="primary" icon={Plus} onClick={submit} disabled={!ready}>
                    {t('shield_data.describe_create', 'Create type')}
                </Button>
            </div>
        </div>
    );
}

function OwnDataLanding({
    types, readOnly, automations, note, onStart, onDescribe, t,
}: {
    types: CustomDataType[];
    readOnly: boolean;
    automations: boolean;
    note: string | null;
    onStart: (starter: StarterId) => void;
    onDescribe: (text: string) => void;
    t: TranslateFn;
}) {
    const labelId = useId();
    const disabled = readOnly || types.length >= LIMITS.types;
    return (
        <Card className="flex flex-col gap-5 px-6 py-5">
            <OwnDataIntro automations={automations} t={t} />
            {note && <p role="status" className={cx('m-0 -mt-2 font-medium text-[var(--success-ink)]', TEXT_SM)}>{note}</p>}
            <div role="group" aria-labelledby={labelId} className="flex flex-col gap-2">
                <SectionLabel id={labelId}>{t('shield_data.starters_label', 'Start from an example')}</SectionLabel>
                <div className="grid gap-3 grid-cols-1 @min-[560px]/pane:grid-cols-2">
                    {STARTERS.map(s => (
                        <StarterTile
                            key={s.id}
                            starter={s}
                            placeholder={starterPlaceholder(s.id, types, t)}
                            disabled={disabled}
                            onPick={() => onStart(s.id)}
                            t={t}
                        />
                    ))}
                </div>
            </div>
            <DescribeRow disabled={disabled} onCreate={onDescribe} t={t} />
        </Card>
    );
}

export default OwnDataLanding;
