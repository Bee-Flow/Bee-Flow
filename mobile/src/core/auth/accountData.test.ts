/**
 * The account data features keep on the phone: every registered kind is
 * cleared, one failing kind does not keep the others, and the owner key names
 * both the account and its server.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

import { getServerUrl, setServerUrl } from '@/core/api/server';
import { clearRecentSearches, loadRecentSearches, pushRecentSearch } from '@/features/search/model/recent';

import { accountScope, clearAccountData, registerAccountData, resetAccountDataForTests, switchServer } from './accountData';

beforeEach(async () => {
    resetAccountDataForTests();
    await AsyncStorage.clear();
});

describe('account data', () => {
    it('clears every registered kind, also when one of them fails', async () => {
        const cleared: string[] = [];
        registerAccountData('a', () => {
            cleared.push('a');
        });
        registerAccountData('broken', () => {
            throw new Error('storage busy');
        });
        registerAccountData('b', async () => {
            cleared.push('b');
        });
        await expect(clearAccountData()).resolves.toBeUndefined();
        expect(cleared).toEqual(['a', 'b']);
    });

    it('recent searches go with it', async () => {
        registerAccountData('search.recent', clearRecentSearches);
        await pushRecentSearch('salary review');
        await clearAccountData();
        expect(await loadRecentSearches()).toEqual([]);
    });

    it('moving to another server clears it; choosing the same server again does not', async () => {
        let cleared = 0;
        registerAccountData('count', () => {
            cleared += 1;
        });
        await setServerUrl('https://bee.example');
        await switchServer('https://bee.example');
        expect(cleared).toBe(0);
        await switchServer('https://other.example');
        expect(cleared).toBe(1);
        expect(getServerUrl()).toBe('https://other.example');
        await switchServer(null);
        expect(cleared).toBe(2);
        expect(getServerUrl()).toBeNull();
    });

    it('owns per account and server, and has no owner without both', () => {
        expect(accountScope('u1', 'https://bee.example')).toBe('https://bee.example|u1');
        expect(accountScope('u1', 'https://other.example')).not.toBe(accountScope('u1', 'https://bee.example'));
        expect(accountScope(null, 'https://bee.example')).toBeNull();
        expect(accountScope('u1', null)).toBeNull();
    });
});
