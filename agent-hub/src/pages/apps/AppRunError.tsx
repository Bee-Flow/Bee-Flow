import { ArrowLeft, CircleSlash, RefreshCw, Users } from 'lucide-react';
import { PAGE_ROUTES } from '@/authedApp/appRoutes';
import EmptyState from '@/components/shared/EmptyState';
import useTranslation, { type TranslateFn } from '@/hooks/useTranslation';
import { navigate } from '@/router/history';
import { Button } from '@/ui/Button';
import type { RuntimeLoadError } from './AppRunPage.types';

interface AppRunErrorProps {
    error?: RuntimeLoadError | null;
    onRetry: () => void;
    /** False inside a Nextcloud app-menu entry, which has nothing of Bee Flow to go back to. */
    canLeave: boolean;
}

/**
 * The server distinguishes "published to groups you are not in" (403
 * not_in_audience — you are in the org, the app exists, the owner can widen
 * it) from the uniform 404 a stranger gets. Inside Nextcloud the app's icon is
 * instance-wide, so this is the screen a colleague outside the audience lands
 * on; it has to say what to do about it.
 */
function wordsFor(error: RuntimeLoadError | null | undefined, t: TranslateFn) {
    const status = error?.status;
    if (status === 403 && error?.code === 'not_in_audience') {
        return {
            refused: true, Icon: Users,
            title: t('apps.run.restricted_title', 'This app is shared with specific groups'),
            description: t('more_menu.app_not_in_group', 'It is published to specific groups in your organisation and you are not in one of them. Ask the app’s owner or your administrator to share it with your group.'),
        };
    }
    if (status === 403 || status === 404) {
        return {
            refused: true, Icon: CircleSlash,
            title: t('apps.run.not_available_title', 'This app is not available to you'),
            description: t('apps.run.not_available_body', 'It may be unpublished, or you may not have access. Ask the app’s owner to publish it or share it with your group.'),
        };
    }
    return {
        refused: false, Icon: CircleSlash,
        title: t('apps.run.load_failed_title', 'Could not load this app'),
        description: error?.message || t('apps.run.load_failed_body', 'Something went wrong while loading the app.'),
    };
}

/** Why an app did not open, and the ways on: again (only where that can help), and back. */
export default function AppRunError({ error, onRetry, canLeave }: AppRunErrorProps) {
    const { t } = useTranslation();
    const { refused, Icon, title, description } = wordsFor(error, t);
    return (
        <div className="h-full bg-[var(--bg-primary)]">
            <EmptyState
                icon={<Icon className="w-12 h-12" />}
                title={title}
                description={description}
                action={(
                    <div className="flex flex-wrap justify-center gap-2">
                        {!refused && <Button icon={RefreshCw} onClick={onRetry}>{t('apps.run.try_again', 'Try again')}</Button>}
                        {canLeave && (
                            <Button icon={ArrowLeft} onClick={() => navigate(PAGE_ROUTES.toolbox, { state: { page: 'toolbox' } })} data-testid="app-run-back">
                                {t('more_menu.back_to_bee_flow', 'Back to Bee Flow')}
                            </Button>
                        )}
                    </div>
                )}
            />
        </div>
    );
}
