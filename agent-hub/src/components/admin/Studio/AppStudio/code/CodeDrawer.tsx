import SideDrawer from '@/components/shared/SideDrawer';
import useTranslation from '@/hooks/useTranslation';
import CodeFilesView from './CodeFilesView';

/**
 * The code of the app in the wide panel on the right, wherever it is opened from (the palette's
 * "Open code" and "All files", the inspector of a code component): the same panel each time, and
 * the editor in it fills its height. `focus` (a component name) opens that component's entry file.
 *
 * The panel's content gets the height of the panel's body (`h-full`, not only a minimum): every
 * flex box below it then has a definite height, so the editor's own 100% resolves to the room left
 * under the build state and the file list. With a minimum alone each 100% resolved to nothing and
 * the code editor was a strip a few pixels high, the plain-text box two lines.
 */
export default function CodeDrawer({ appId, focus, open, onClose }: { appId: string; focus: string | null; open: boolean; onClose: () => void }) {
    const { t } = useTranslation();
    return (
        <SideDrawer
            open={open}
            onClose={onClose}
            mode="modal"
            header={t('studio_code.panel_title', 'Code')}
            ariaLabel={t('studio_code.panel_title', 'Code')}
            testId="code-drawer"
            className="h-full"
        >
            {open ? <CodeFilesView appId={appId} focus={focus} /> : null}
        </SideDrawer>
    );
}
