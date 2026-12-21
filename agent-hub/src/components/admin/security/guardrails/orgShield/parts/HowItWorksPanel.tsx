import {
    ArrowRight, Ban, Bot, Gauge, MessageSquareText, Replace, ScanSearch, Send,
    ShieldCheck, Tags, TriangleAlert, UserCheck, Wrench,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import type { TranslateFn } from '@/hooks/useTranslation';
import { Button } from '@/ui/Button';
import { cx, TEXT_MD, TEXT_SM } from '@/ui/cx';
import Modal from '@/components/shared/Modal';
import type { GuardStatus } from './DetectionStatusPill';

/**
 * "How this works" — the explanation, in the app.
 *
 * ── Why not a docs link ───────────────────────────────────────────────────
 * It was one, and that is wrong for this button in three ways. It leaves the
 * screen an admin is mid-way through configuring (with unsaved edits, which
 * in-app navigation cannot warn about); it is unreachable on an air-gapped
 * self-host, which is a large share of this product's installs; and the docs
 * page it pointed at describes an older version of this very screen. The
 * explanation belongs beside the controls it explains.
 *
 * Explain the active policy, scope and failure behaviour. Default
 * handling and the outbound check are distinct input paths.
 *
 * The steps carry the SAME numbers as the path strip above the page, so "step
 * 3" means one thing wherever it is read. "Your own data" is step 2 there;
 * its text says it is found in the same scan as step 1.
 */

type NoteTone = 'info' | 'warning' | 'error';

// Literal classes per tone: Tailwind only generates what it sees spelled out.
const NOTE_TONE: Record<NoteTone, { box: string; icon: string }> = {
    info: { box: 'bg-[var(--ui-info-soft)] border-transparent', icon: 'text-[var(--ui-info)]' },
    warning: { box: 'bg-[var(--ui-warning-soft)] border-transparent', icon: 'text-[var(--ui-warning)]' },
    error: { box: 'bg-[var(--ui-danger-soft)] border-[var(--ui-danger)]', icon: 'text-[var(--ui-danger)]' },
};

function Stage({ n, Icon, title, body, onGoTo, goToLabel }: {
    n?: number;
    Icon: LucideIcon;
    title: string;
    body: string;
    onGoTo?: () => void;
    goToLabel?: string;
}) {
    return (
        <div className="flex gap-3">
            <span
                aria-hidden="true"
                className="size-7 rounded-[var(--ui-radius-md)] grid place-items-center shrink-0 mt-0.5 border border-[var(--ui-border)] bg-[var(--ui-bg-subtle)] text-[var(--ui-text-muted)]"
            >
                <Icon className="size-4" />
            </span>
            <div className="min-w-0">
                <h4 className={cx('font-semibold m-0 text-[var(--ui-text)]', TEXT_MD)}>
                    {n != null && <span className="text-[var(--ui-text-subtle)]">{n}. </span>}
                    {title}
                </h4>
                <p className={cx('mt-0.5 mb-0 text-[var(--ui-text-muted)]', TEXT_SM)}>{body}</p>
                {onGoTo && (
                    <Button variant="ghost" size="sm" onClick={onGoTo} className="mt-1 -ml-2">
                        {goToLabel}
                        <ArrowRight className="size-3.5" aria-hidden="true" />
                    </Button>
                )}
            </div>
        </div>
    );
}

function Note({ tone = 'info', Icon, children }: { tone?: NoteTone; Icon: LucideIcon; children: ReactNode }) {
    return (
        <div className={cx('flex gap-2.5 items-start rounded-[var(--ui-radius-md)] px-4 py-3 border', NOTE_TONE[tone].box)}>
            <Icon className={cx('size-4 shrink-0 mt-0.5', NOTE_TONE[tone].icon)} aria-hidden="true" />
            <p className={cx('m-0 text-[var(--ui-text)]', TEXT_MD)}>{children}</p>
        </div>
    );
}

/** The path, in the order a message travels it, numbered as on the strip. */
function PathStages({ go, t }: { go: (tab: string) => () => void; t: TranslateFn }) {
    return (
        <div className="flex flex-col gap-3.5">
            <Stage
                Icon={MessageSquareText}
                title={t('admin.shield_hiw_in_title', 'Someone sends a message')}
                body={t('admin.shield_hiw_in_body',
                    'A chat, an agent, or — if you leave “Also protect automations” on — an automation running overnight with nobody watching.')}
            />
            <Stage
                n={1}
                Icon={ScanSearch}
                title={t('admin.shield_tab_detection', 'What we look for')}
                body={t('admin.shield_hiw_detect_body',
                    'The text is scanned for the kinds of personal data you ticked. A kind you did NOT tick is never asked of the model, so it can never be found — which is why a shield that is on with nothing ticked finds nothing at all.')}
                onGoTo={go('detection')}
                goToLabel={t('admin.shield_hiw_open_detection', 'Open the matrix')}
            />
            <Stage
                n={2}
                Icon={Tags}
                title={t('shield_data.tab_label', 'Your own data')}
                body={t('shield_data.hiw_body',
                    'In the same scan we also look for the kinds of data only your organisation has, like project code names or customer numbers. You add them yourself, test them on example sentences, and each gets its own placeholder, such as [project_code_1].')}
                onGoTo={go('owndata')}
                goToLabel={t('shield_data.hiw_open', 'Open Your own data')}
            />
            <Stage
                n={3}
                Icon={Replace}
                title={t('admin.shield_posture_action', 'When we find something')}
                body={t('privacy_compliance.hiw_process', 'By default, Bee Flow can block a message or replace personal data with placeholders. With placeholders the model sees [email_1] and Bee Flow restores the address in the answer.')}
                onGoTo={go('processing')}
                goToLabel={t('shield_shell.hiw_open_processing', 'Open When we find something')}
            />
            <Stage
                n={4}
                Icon={Send}
                title={t('admin.shield_tab_outbound', 'Leaving your org')}
                body={t('privacy_compliance.hiw_outbound', 'For Direct Chat and agent chats, you can choose to ask the sender, hide personal data automatically or stop the message. You can include internal models in the check.')}
                onGoTo={go('outbound')}
                goToLabel={t('shield_shell.hiw_open_outbound', 'Open Leaving your org')}
            />
            <Stage
                Icon={Bot}
                title={t('admin.shield_hiw_out_title', 'The AI answers')}
                body={t('privacy_compliance.hiw_result', 'The activity view shows recorded checks and their outcomes. A message without a recorded finding may still contain personal data.')}
                onGoTo={go('activity')}
                goToLabel={t('admin.shield_hiw_open_activity', 'Open the evidence')}
            />
        </div>
    );
}

function WorthKnowing({ t }: { t: TranslateFn }) {
    return (
        <div className="flex flex-col gap-2.5">
            <h4 className={cx('font-semibold m-0 text-[var(--ui-text)]', TEXT_MD)}>
                {t('admin.shield_hiw_also_title', 'Three more things worth knowing')}
            </h4>
            <Stage
                Icon={Gauge}
                title={t('admin.shield_hiw_dial_title', 'The strictness dial runs backwards')}
                body={t('admin.shield_hiw_dial_body',
                    'It is a confidence threshold, so a LOWER percentage finds MORE. That is why the levels are named rather than numbered, and why the slider says “finds more” and “finds less” instead of 10% and 100%. Balanced is the setting every published quality figure was measured at.')}
            />
            <Stage
                Icon={Wrench}
                title={t('admin.shield_hiw_precedence_title', 'These rules run first')}
                body={t('admin.shield_hiw_precedence_body',
                    'Before any rules set on an individual agent. An agent can be stricter, never looser — if the two disagree, the stricter one wins.')}
            />
            <Stage
                Icon={Ban}
                title={t('admin.shield_hiw_exceptions_title', 'Two lists work the opposite way round')}
                body={t('shield_data.hiw_exceptions_body',
                    '“Your own data” adds your own words, formats and names on top of everything else. Lists of words and fixed formats keep working even when the detection service is down, because they need no model. “Never hide these” does the reverse: those values stay visible to the AI, in every category, permanently, and they have to match exactly. Allowing “Shell” does not allow “Shell Advies BV”.')}
            />
        </div>
    );
}

function HowItWorksPanel({ open, onClose, guard, onGoTo, t }: {
    open: boolean;
    onClose: () => void;
    guard: GuardStatus | null;
    onGoTo?: (tab: string) => void;
    t: TranslateFn;
}) {
    const guardDown = !!guard && (guard.configured === false || guard.reachable === false);

    const go = (tab: string) => () => { onClose(); onGoTo?.(tab); };

    return (
        <Modal
            open={open}
            onClose={onClose}
            placement="right"
            size="md"
            title={t('admin.shield_hiw_title', 'How the Privacy Shield works')}
            description={t('admin.shield_hiw_subtitle',
                'What happens to a message, in the order it happens, and which of these panes decides what.')}
        >
            <div className="flex flex-col gap-4">
                <Note tone="info" Icon={ShieldCheck}>
                    {t('privacy_compliance.hiw_location', 'Detection uses your configured scan service and local rules. Which data reaches an AI model depends on the selected categories, scope, action and failure settings.')}
                </Note>

                <PathStages go={go} t={t} />

                <Note tone="warning" Icon={UserCheck}>
                    <strong className="font-semibold">
                        {t('privacy_compliance.hiw_rule', 'How steps 3 and 4 work together')}
                    </strong>{' '}
                    {t('privacy_compliance.hiw_priority', 'For chat text, step 4 replaces the default action in step 3 when enabled. With internal models excluded, the chat skips this scan for those models. Separate pattern rules and upload checks can still apply.')}
                </Note>

                <WorthKnowing t={t} />

                <Note tone={guardDown ? 'error' : 'info'} Icon={guardDown ? TriangleAlert : ScanSearch}>
                    {guardDown
                        ? t('privacy_compliance.hiw_down', 'The detection service is unavailable. The failure setting controls whether unchecked text can be sent. Local words and patterns can still be detected.')
                        : t('privacy_compliance.hiw_guard', 'The scan service detects the selected categories. Local words and patterns can run separately. If the service fails, the failure setting decides whether the message can continue.')}
                </Note>
            </div>
        </Modal>
    );
}

export default HowItWorksPanel;
