import { useRef, useState, type DragEvent } from 'react';
import { FilePlus2, FolderOpen, LaptopMinimal, Plus } from 'lucide-react';
import useTranslation from '@/hooks/useTranslation';
import type { NodeProps } from '../components/appNode.types';
import type { BindingInput } from '../resolveBinding.types';
import { resolveBinding } from '../resolveBinding';
import { Control } from './controls';
import { readLimits } from './intake';
import { failureText } from './messages';
import { readPlan } from './regions';
import { useFileQueue } from './useFileQueue';
import type { Translate } from '../actionRunner/core';
import type { FileQueue } from './queue';

function skippedInfo(t: Translate, { skipped }: ReturnType<FileQueue['add']>) {
    return [
        skipped.type && t('studio_files.skip_type', 'Wrong type ({count})', { count: skipped.type }),
        skipped.size && t('studio_files.skip_size', 'Too large ({count})', { count: skipped.size }),
        skipped.duplicate && t('studio_files.skip_duplicate', 'Duplicate ({count})', { count: skipped.duplicate }),
        skipped.excess && t('studio_files.skip_limit', 'Queue full ({count})', { count: skipped.excess }),
    ].filter(Boolean).join(' · ');
}

function useDropTarget({ node }: NodeProps) {
    const { queue, state, active, runtime, notify } = useFileQueue(node);
    const { t } = useTranslation();
    const [error, setError] = useState('');
    const [over, setOver] = useState(false);
    const props = node.props ?? {};
    const limits = readLimits(props);

    function add(list: FileList | null) {
        if (!active || !list?.length) return;
        const read = (input: unknown) => input == null ? undefined : resolveBinding(input as BindingInput, runtime).value;
        try {
            const plan = readPlan({ ...props, terms: read(props.terms), regions: read(props.regions) });
            const result = queue.add(Array.from(list), limits, plan);
            setError(skippedInfo(t, result));
            if (result.added) notify();
        } catch (e) { setError(failureText(t, e)); }
    }

    function drop(e: DragEvent) {
        e.preventDefault();
        setOver(false);
        add(e.dataTransfer.files);
    }
    function drag(e: DragEvent) {
        e.preventDefault();
        if (active && e.dataTransfer.types.includes('Files')) setOver(true);
    }

    return { add, error, over, active, limits, compact: state.items.length > 0,
        events: { onDrop: drop, onDragOver: drag, onDragLeave: () => setOver(false) } };
}

export default function FileDropzone({ node }: NodeProps) {
    const { t } = useTranslation();
    const picker = useRef<HTMLInputElement>(null);
    const folder = useRef<HTMLInputElement>(null);
    const { add, error, over, active, limits, compact, events } = useDropTarget({ node });
    const input = {
        type: 'file', hidden: true, multiple: true, disabled: !active,
        accept: limits.accept === '*' ? undefined : limits.accept,
        onChange: ({ currentTarget }: { currentTarget: HTMLInputElement }) => {
            add(currentTarget.files);
            currentTarget.value = '';
        },
    };
    const custom = node.props?.label;
    const label = typeof custom === 'string' && custom.trim() ? custom : t('studio_files.drop', 'Drop files here');
    const folderLabel = t('studio_files.folder', 'Choose folder');
    const button = compact ? t('studio_files.more', 'Add files') : t('studio_files.choose', 'Choose files');
    const detail = t('studio_files.limits', 'Up to {count} files · {size} MB each', { count: limits.maxFiles, size: limits.maxBytes / 1048576 });

    return <div className="bfa-file_dropzone__root min-w-0 text-[var(--text-primary)]">
        <div {...events} data-dragging={over}
            className={['bfa-file_dropzone__target flex flex-wrap items-center justify-between gap-3 rounded-[var(--app-radius,10px)] border border-dashed px-4',
                compact ? 'py-2.5' : 'py-5', over ? 'border-[var(--app-accent,var(--app-primary))] bg-[var(--bg-secondary)]' : 'border-[var(--border-default)] bg-[var(--bg-primary)]'].join(' ')}>
            <div className="flex min-w-0 flex-wrap items-center gap-3">
                {!compact && <FilePlus2 className="text-[var(--app-accent,var(--app-primary))]" size={26} />}
                <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="break-words text-sm font-semibold">{label}</span>
                        <span className="inline-flex items-center gap-1 text-xs text-[var(--text-secondary)]">
                            <LaptopMinimal size={14} />{t('studio_files.local', 'On this device')}
                        </span>
                    </div>
                    <div className="bfa-file_dropzone__hint break-words text-xs text-[var(--text-secondary)]">{detail} · {limits.accept}</div>
                </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
                <input {...input} aria-label={button} ref={picker} data-local-files="picker" />
                <Control disabled={!active} className="bfa-file_dropzone__button" intent="primary" onClick={() => picker.current?.click()}>
                    <Plus size={16} />{button}
                </Control>
                {node.props?.allowFolder !== false && <>
                    <input {...input} aria-label={folderLabel} ref={folder} {...{ webkitdirectory: '' }} />
                    <Control disabled={!active} onClick={() => folder.current?.click()}><FolderOpen size={15} />{folderLabel}</Control>
                </>}
            </div>
        </div>
        {error && <p className="bfa-file_dropzone__error mt-2 text-xs text-[var(--error-ink,var(--error))]" role="alert">{error}</p>}
    </div>;
}
