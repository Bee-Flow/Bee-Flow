// Shared mock of lib/opaque.ts (the real one loads a wasm OPAQUE client and seals its requests).
// Opt in from a test with:
//   vi.mock('../lib/opaque', () => import('@/test/opaqueMock'));
// The defaults are an account that is not on OPAQUE: the password does not open there, nothing is
// remembered on this device, so a sign-in goes on to the password route. A test that needs OPAQUE
// to answer sets it per test; mockReset() brings these defaults back.
import { vi } from 'vitest';
import type { OpaqueLoginResult, PinLoginResult, SignInScheme } from '../lib/opaque';

export const opaqueLogin = vi.fn(async (_username: string, _password: string, _attemptId: string): Promise<OpaqueLoginResult> => ({ kind: 'no-match' }));
export const registerOpaquePassword = vi.fn(async (_password: string, _dek: string | null): Promise<void> => undefined);
export const rememberScheme = vi.fn(async (_username: string, _scheme: SignInScheme): Promise<void> => undefined);
export const rememberedScheme = vi.fn(async (_username: string): Promise<SignInScheme | null> => null);
export const opaquePinRegister = vi.fn(async (_pin: string, _dek?: string | null, _confirmReplace?: boolean): Promise<{ recoveryKey: string | null; dek: string }> => ({ recoveryKey: null, dek: '' }));
export const opaquePinLogin = vi.fn(async (_pin: string): Promise<PinLoginResult> => ({ needsSetup: true }));
