import type { AppExemptions, ToolClass } from './toolPiiExemptions.mts';
import type { resolveRegexCollections } from './regexCollections.mts';

export interface ToolRule {
    blockCategories?: string[];
    appExemptions?: AppExemptions;
}

/** Older rows may omit a control. The editor preserves unfamiliar fields without interpreting them. */
export interface ShieldPolicy extends Record<string, unknown> {
    enabled?: boolean;
    scope?: { userInput?: boolean; agentOutput?: boolean };
    action?: string;
    collectionIds?: string[];
    explicitPiiCategories?: boolean;
    piiDetectionCategories?: string[];
    piiDetectionConfidenceThreshold?: number;
    piiDetectionAction?: string;
    piiFailureMode?: string;
    piiAllowTerms?: Array<string | { term: string }>;
    piiAllowPublicOrgs?: boolean;
    attachmentLargeInputPolicy?: string;
    webSearchGuardEnabled?: boolean;
    webSearchGuardPiiCategories?: string[];
    toolPiiPolicy?: Partial<Record<ToolClass, ToolRule>>;
    customSensitiveTerms?: unknown[];
    customDataTypes?: unknown[];
    dlpEnabled?: boolean;
    dlpScope?: string;
    dlpMode?: string;
    dlpAlwaysReview?: boolean;
    dlpFailureMode?: string;
    dlpAllowlistedHosts?: string[];
    monitorIntegrations?: boolean;
    euModeEnabled?: boolean;
    privacy_scan_knowledge_bases?: boolean;
    applyToAutomations?: boolean;
    disableSearchOnUpload?: boolean;
    showRawPayload?: boolean;
}

export interface ShieldDocument extends ShieldPolicy {
    _draft?: ShieldPolicy;
    _managedRevision?: string;
    _draftTestsKey?: string;
    updatedAt?: string;
    updatedBy?: string;
}

export interface ShieldDefaults {
    piiDetectionCategories?: string[];
    regexGuardrails?: Parameters<typeof resolveRegexCollections>[1];
}
