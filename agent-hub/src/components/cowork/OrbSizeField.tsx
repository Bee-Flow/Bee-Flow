import { useId } from 'react';
import { ORB_SIZES, orbSizeOf, type OrbSize } from '@/api/coworkPolicy';
import type { OrbPreference } from '@/api/queries/coworkView';
import { useTranslation } from '@/hooks/useTranslation';
import { Select } from '@/ui/fields';

type Props = { disabled: boolean } & (
    | { personal: true; value: OrbPreference; inherited: OrbSize; unavailable: boolean; onSelect: (size: OrbPreference) => void }
    | { personal?: false; value?: OrbSize; onSelect: (size: OrbSize) => void }
);

/** A personal choice can follow the organisation again. Its default can only be a concrete size. */
export default function OrbSizeField(props: Props) {
    const { t } = useTranslation();
    const id = useId();
    const sizes = {
        auto: t('cowork_panels.orb.auto', 'Automatic'),
        large: t('cowork_panels.orb.large', 'Large'),
        compact: t('cowork_panels.orb.compact', 'Compact'),
        off: t('cowork_panels.orb.off', 'Hidden'),
    };
    function choose(value: string) {
        if (props.personal && value === 'inherit') return props.onSelect(value);
        const size = orbSizeOf(value);
        if (size) props.onSelect(size);
    }
    const label = props.personal ? t('cowork_panels.orb.label', 'Bee’s orb') : t('cowork_panels.orb.default', 'Default appearance of Bee’s orb');
    const hint = props.personal
        ? t('cowork_panels.orb.explain', 'Automatic gives the orb more room on the home page and keeps it small while you work. Progress is always shown in words.')
        : t('cowork_panels.orb.org_hint', 'Applies to everyone who follows this default. Each person can choose their own appearance in Cowork preferences.');
    return <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={id} className="text-sm font-medium text-[var(--ui-text)]">{label}</label>
        <Select id={id} wrapperClassName="w-full max-w-md" value={props.value ?? 'auto'} disabled={props.disabled}
            aria-describedby={id + '-hint'} onChange={event => choose(event.target.value)}>
            {props.personal && <option value="inherit">{props.unavailable
                ? t('cowork_panels.orb.unavailable', 'Follow default')
                : t('cowork_panels.orb.inherit', 'Follow default ({size})', { size: sizes[props.inherited] })}</option>}
            {ORB_SIZES.map(size => <option key={size} value={size}>{sizes[size]}</option>)}
        </Select>
        <span id={id + '-hint'} className="text-[13px] leading-5 text-[var(--ui-text-muted)]">{hint}</span>
    </div>;
}
