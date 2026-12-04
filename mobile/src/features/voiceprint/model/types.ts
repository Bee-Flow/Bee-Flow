/** The voice profile as the availability call reports it. */

export interface VoiceprintMeta {
    status: string | null;
    createdAt: string | null;
    lastMatchedAt: string | null;
    errorCode: string | null;
}

export interface VoiceprintLimits {
    minSeconds: number;
    targetSeconds: number;
    maxSeconds: number;
}

export interface VoiceprintAvailability {
    available: boolean;
    enrolled: boolean;
    voiceprint: VoiceprintMeta | null;
    coverage: { enrolled: number; members: number };
    limits: VoiceprintLimits;
}
