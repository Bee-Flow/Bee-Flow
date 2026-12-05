import { CheckCell } from '../ownData/ui';

/**
 * One answer cell of the matrix: a real checkbox named by row AND column
 * ("Person names — Hide from AI"), or a lock when the column is not licensed.
 * The same cell as the own-data list's, so both tables draw the kit checkbox.
 */
export default function MatrixCell({
    checked, disabled, locked, name, onChange,
}: {
    checked: boolean;
    disabled?: boolean;
    locked?: boolean;
    name: string;
    onChange: (on: boolean) => void;
}) {
    return <CheckCell checked={checked} disabled={disabled} locked={locked} name={name} onChange={onChange} />;
}
