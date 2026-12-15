/** One way to fix a failed step, as the server's error classifier offers it. */
export interface ErrorFix {
    id: 'share_folder' | 'switch_account' | 'reconnect' | 'pick_other' | 'open_settings' | 'retry' | string;
    /** English, from the server: the fallback when no key translates it. */
    label?: string | null;
    /** 'automations.output.fix_*': the server's translation key for the label. */
    labelKey?: string | null;
    params?: Record<string, unknown> | null;
}

/** A run-step row's `errorInfo` (server: automation_run_steps.error_info). */
export interface StepErrorInfo {
    code?: string | null;
    title?: string | null;
    cause?: string | null;
    settingKey?: string | null;
    fixes?: ErrorFix[] | null;
    technical?: string | null;
    titleKey?: string | null;
    causeKey?: string | null;
    params?: Record<string, unknown> | null;
}
