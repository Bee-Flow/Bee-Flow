import type { TranslateFn } from '@/hooks/useTranslation';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import { TABS } from '../orgShieldTabs';
import { SHIELD_ROW } from '../shieldLayout';

/**
 * Amber, above the pane: a save that landed but not exactly as asked.
 * Reported as a plain success, this is how an admin ends up believing a
 * setting took.
 *
 * Naming the clamped setting is half the job; the other half is getting
 * there. Each pane the note concerns gets a jump button, because without it
 * the admin has the sentence and still has to work out which pane owns it.
 */
function ShieldClampBanner({
    text, tabs = [], onGoTo, t,
}: { text: string; tabs?: string[]; onGoTo: (id: string) => void; t: TranslateFn }) {
    return (
        <div className={`px-6 pt-3 shrink-0 ${SHIELD_ROW}`}>
            {/* The kit's warning Banner (role="status", as before), rounded to
                sit in the pane's row; the step buttons are its action. */}
            <div className="overflow-hidden rounded-[var(--ui-radius-md)]">
                <Banner
                    tone="warning"
                    message={text}
                    action={tabs.length > 0 ? (
                        <span className="flex flex-wrap gap-1.5">
                            {tabs.map(id => {
                                const stage = TABS.find(x => x.id === id);
                                if (!stage) return null;
                                return (
                                    <Button key={id} size="sm" icon={stage.Icon} onClick={() => onGoTo(id)}>
                                        {t(stage.labelKey, stage.fallback)}
                                    </Button>
                                );
                            })}
                        </span>
                    ) : undefined}
                />
            </div>
        </div>
    );
}

export default ShieldClampBanner;
