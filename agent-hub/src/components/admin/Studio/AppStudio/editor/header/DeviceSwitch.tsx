/**
 * The Preview's device switch: the canvas column as it always was ('fit'), or
 * a frame at a desktop, tablet or phone width (DeviceFrame). Shown only while
 * the Preview is open; the choice lives in the editor store, never in the
 * definition.
 */
import { useRef, useState } from 'react';
import AnchoredMenu from '@/components/shared/AnchoredMenu';
import { HeaderChoice } from './HeaderMenus';
import { Maximize2, Monitor, Smartphone, Tablet } from 'lucide-react';
import SegmentedControl from '@/components/shared/SegmentedControl';
import useTranslation from '@/hooks/useTranslation';
import { useAppEditorState } from '../../state/appEditorState';
import type { PreviewDevice } from '../../state/appEditorState';
import { DEVICE_WIDTH, deviceLabel } from '../DeviceFrame';

const icons = { fit: Maximize2, desktop: Monitor, tablet: Tablet, phone: Smartphone };
const devices = Object.keys(icons) as PreviewDevice[];

export default function DeviceSwitch() {
    const { t } = useTranslation();
    const { previewDevice, dispatch } = useAppEditorState();
    const [open, setOpen] = useState(false);
    const anchor = useRef<HTMLButtonElement>(null);
    const Current = icons[previewDevice];
    const label = t('studio_apps_device.switch_aria', 'Preview width');
    const name = (device: PreviewDevice) => device === 'fit'
        ? t('studio_apps_device.fit', 'Fit to canvas')
        : t('studio_apps_device.option', '{device}, {width} px', { device: deviceLabel(device, t), width: DEVICE_WIDTH[device] });
    function choose(device: PreviewDevice) {
        setOpen(false);
        dispatch({ type: 'set_preview_device', device });
    }
    return (
        <div className="shrink-0" data-testid="device-switch">
            <SegmentedControl<PreviewDevice>
                size="sm"
                className="*:px-2! *:gap-0! @max-[720px]/edhead:hidden!"
                ariaLabel={label}
                value={previewDevice}
                onChange={choose}
                options={devices.map((value) => {
                    const Icon = icons[value];
                    const title = name(value);
                    return { value, title, label: <span className="sr-only">{title}</span>, icon: <Icon className="h-3 w-3" aria-hidden /> };
                })}
            />
            <button type="button" ref={anchor} aria-label={label} aria-haspopup="menu" aria-expanded={open}
                title={`${label} · ${name(previewDevice)}`}
                className="hidden size-8 items-center justify-center rounded-lg border border-[var(--border-default)] text-[var(--text-primary)] hover:bg-[var(--bg-tertiary)] @max-[720px]/edhead:inline-flex"
                onClick={() => setOpen(!open)}>
                <Current className="size-3.5" aria-hidden />
            </button>
            <AnchoredMenu open={open} onClose={() => setOpen(false)} anchorRef={anchor} align="right" role="menu" minWidth={185}>
                {devices.map((device) => (
                    <HeaderChoice key={device} label={name(device)} checked={device === previewDevice} onClick={() => choose(device)} />
                ))}
            </AnchoredMenu>
        </div>
    );
}
