import type { SettingsUser } from '../settings/shell/settingsShellTypes';

/** An issued certificate as the drawer shows it. */
export interface CertificateRecord {
    certificateId: string;
    title?: string;
    level?: string | null;
    serial?: string;
    imageUrl?: string;
    pdfUrl?: string;
    verifyUrl?: string;
    linkedInUrl?: string;
    isPublic?: boolean;
}

/** The person the Learning Center is for. */
export type LearningCenterUser = (SettingsUser & { id?: string }) | null | undefined;

export interface LearnPageProps {
    user: LearningCenterUser;
}
