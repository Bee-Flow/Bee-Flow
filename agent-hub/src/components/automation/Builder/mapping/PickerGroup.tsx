import { ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { canonicalRefPath } from '../../../../utils/bindingHelpers.helpers';
import { useTranslation } from '../../../../hooks/useTranslation';
import { listBadgeClass } from '../flow/settings/formStyles';
import { VariableChoice } from './VariableChoice';
import { fieldListShape } from './listShape';
import { humanizeFieldKey } from '../flow/displayHelpers';
import { friendlyBasePath } from './VariableTree';
import { fieldLabelText } from './upstream/routeFieldLabel';
import type { GroupField } from './deepFields';
import type { PickerGroupProps, PickerLeafProps, LeafTextProps } from './VariablePicker.types';
import { leafValueText } from './VariablePicker.helpers';

export function PickerGroup({ group, onPick, onHoverField, previewSample = null, currentPath = '', searching = false }: PickerGroupProps) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(true);
    const caption = friendlyBasePath(group.basePath, group.label);
    return (
        <div className="border-b border-[var(--border-default)] last:border-b-0">
            <button
                type="button"
                onClick={() => setOpen(o => !o)}
                aria-expanded={open}
                // The base path lives on the header itself, so it stays one
                // hover away even for a group whose caption is dropped as a
                // stutter of its own label.
                title={group.basePath}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-xs hover:bg-[var(--bg-secondary)]"
            >
                {open
                    ? <ChevronDown size={12} className="text-[var(--text-tertiary)]" />
                    : <ChevronRight size={12} className="text-[var(--text-tertiary)]" />}
                <span className="text-[var(--text-primary)] font-medium truncate">{group.label}</span>
                {/* This popover is the control that exists so nobody has to know
                    the path — and it led with one, in monospace, id and all
                    (`steps.act_4d3307a.output`). The caption now says it in
                    words, exactly as VariableTree's group row does; the raw
                    base path stays in the `title`, because it is still the
                    string a power user copies into an expression. Demote it,
                    never delete it. */}
                {caption && (
                    <span
                        className="ml-auto text-[10px] text-[var(--text-tertiary)] truncate max-w-[140px]"
                        title={group.basePath}
                    >
                        {caption}
                    </span>
                )}
            </button>
            {open && (group.fields || []).length === 0 && (
                <div className="px-6 py-1 text-[11px] text-[var(--text-tertiary)] italic">{t('automations.variable_picker.no_fields', 'No fields')}</div>
            )}
            {open && (group.fields || []).map(f => (
                <PickerLeaf
                    key={f.path}
                    field={f}
                    depth={1}
                    onPick={onPick}
                    onHoverField={onHoverField}
                    previewSample={previewSample}
                    currentPath={currentPath}
                    searching={searching}
                />
            ))}
        </div>
    );
}

function PickerLeaf({ field, depth, onPick, onHoverField, previewSample = null, currentPath = '', searching = false }: PickerLeafProps) {
    // null = the author has not toggled this row: closed normally, OPEN while
    // searching, so a match deep in a list ("address" under Value ▸ From ▸
    // Email address) is on screen rather than behind a collapsed parent.
    const [toggled, setToggled] = useState<boolean | null>(null);
    // By meaning, not spelling: the pill may say `['k']`, the tree `["k"]`.
    const isCurrent = !!currentPath && canonicalRefPath(field.path) === canonicalRefPath(currentPath);
    const hasChildren = Array.isArray(field.children) && field.children.length > 0;
    const expanded = toggled ?? (searching && hasChildren);
    const { t } = useTranslation();
    const name = fieldLabelText(field, t) ?? (humanizeFieldKey(field.key) || field.key);
    // Announce a list before it is picked, with the TRUE flattened count —
    // `field.sample` for a `[*]` path is the first ELEMENT, so counts read
    // from it were simply wrong.
    const shape = fieldListShape(field, previewSample);

    return (
        <>
            <VariableChoice
                name={name}
                path={field.path}
                depth={depth}
                expanded={expanded}
                onToggle={hasChildren ? () => setToggled(!expanded) : undefined}
                onPick={onPick}
                onHover={active => onHoverField(active ? field : null)}
                current={isCurrent}
            >
                <LeafText field={field} name={name} shape={shape} previewSample={previewSample} hasChildren={hasChildren} />
            </VariableChoice>
            {hasChildren && expanded && field.children?.map((c: GroupField) => (
                <PickerLeaf
                    key={c.path}
                    field={c}
                    depth={depth + 1}
                    onPick={onPick}
                    onHoverField={onHoverField}
                    previewSample={previewSample}
                    currentPath={currentPath}
                    searching={searching}
                />
            ))}
        </>
    );
}

function LeafText({ name, field, shape, previewSample, hasChildren }: LeafTextProps & { name: string }) {
    const { t } = useTranslation();
    return (
        <>
            <span className="text-[var(--text-primary)] truncate shrink-0 max-w-[60%]" title={field.key} data-picker-name="">
                {name}
            </span>
            {shape && (
                <span className={listBadgeClass()} title={t(shape.explainKey, shape.explainEn, shape.explainParams)}>
                    {shape.count != null ? `${t('automations.builder.list_word', 'list')} · ${shape.count}` : t('automations.builder.list_word', 'list')}
                </span>
            )}
            <span className="ml-auto min-w-0 text-right text-[11px] text-[var(--text-secondary)] truncate">
                {leafValueText(field, previewSample, t, hasChildren)}
            </span>
        </>
    );
}
