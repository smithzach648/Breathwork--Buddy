import { afterEach, expect, it, vi } from 'vitest';
import { canRemoveElderResources, downloadElderCollection, getElderResources, holdElderCollection,
    readInstalledElder, refreshElderResources } from '../audio/acoustic/r21/authored/offline-resources';

vi.mock('../platform/android', () => ({
    isAndroidApp: true,
    publicMediaRoot: 'https://audio.example.invalid/',
}));
vi.mock('virtual:elder-offline-inventory', () => ({
    default: {
        bundled: true, folder: 'elder-preview/3.0.0/', pin: 'test',
        groups: {
            shared: [{ file: 'manifest.json', bytes: 10, sha256: 'test' }],
            'focus-practice': [{ file: 'focus.flac', bytes: 10, sha256: 'test' }],
            'living-substrate': [{ file: 'living.flac', bytes: 10, sha256: 'test' }],
        },
    },
}));
afterEach(() => vi.unstubAllGlobals());

it('makes both bundled collections ready before any download or cache access', async () => {
    const cacheAccess = vi.fn(() => { throw new Error('CacheStorage must not be used'); });
    const fetcher = vi.fn();
    vi.stubGlobal('caches', { has: cacheAccess, open: cacheAccess });
    vi.stubGlobal('fetch', fetcher);
    const signal = new AbortController().signal;
    expect(Object.values(getElderResources()).map(resource => resource.status)).toEqual(['ready', 'ready']);
    expect(canRemoveElderResources()).toBe(false);
    await refreshElderResources();
    await downloadElderCollection('focus-practice');
    const release = await holdElderCollection('living-substrate', signal);
    release();
    expect(cacheAccess).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
});

it('requests only recordings in the selected collection or shared inventory from the local origin', async () => {
    const signal = new AbortController().signal;
    const fetcher = vi.fn(async (_url: string) => new Response('recording'));
    vi.stubGlobal('fetch', fetcher);
    await readInstalledElder('focus-practice', 'focus.flac', signal);
    await readInstalledElder('focus-practice', 'manifest.json', signal);
    await expect(readInstalledElder('focus-practice', 'living.flac', signal)).resolves.toBeUndefined();
    await expect(readInstalledElder('focus-practice', '../private.flac', signal)).resolves.toBeUndefined();
    expect(fetcher.mock.calls.map(call => call[0])).toEqual([
        new URL(import.meta.env.BASE_URL + 'elder-preview/3.0.0/focus.flac', location.origin).href,
        new URL(import.meta.env.BASE_URL + 'elder-preview/3.0.0/manifest.json', location.origin).href,
    ]);
});
