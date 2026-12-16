import {isAndroidApp, publicMediaRoot} from '../../../../platform/android';
import inventory from 'virtual:elder-offline-inventory';
import type { Collection } from './independent';
import type { ElderFile, ResourceGroup } from './resource-contract';

export type ResourceStatus = 'checking' | 'available' | 'downloading' | 'incomplete' | 'invalid' | 'ready' | 'unavailable';
export interface CollectionResource {
    status: ResourceStatus;
    bytes: number;
    downloaded: number;
    detail?: string;
}

const collections: Collection[] = ['focus-practice', 'living-substrate'];
const maximumFileBytes = 5 * 1024 * 1024;
const cachePrefix = 'breathward-elder/1/';
const lockName = 'breathward-elder-resources';
const cacheName = (group: ResourceGroup) => cachePrefix + inventory!.pin + '/' + group;
const url = (file: string) => new URL(import.meta.env.BASE_URL + inventory!.folder + file, location.origin).href;
const marker = (group: ResourceGroup) => url('.verified-' + group);
const invalidMarker = (group: ResourceGroup) => url('.invalid-' + group);
const required = (collection: Collection): ResourceGroup[] => ['shared', collection];
const fileBytes = (group: ResourceGroup) => inventory?.groups[group].reduce((sum, file) => sum + file.bytes, 0) ?? 0;
export const bundledElder = isAndroidApp && inventory?.bundled === true;
const possible = () => !!inventory && typeof caches !== 'undefined' && !!globalThis.crypto?.subtle;
const browserLock = () => typeof navigator !== 'undefined' ? navigator.locks : undefined;
const listeners = new Set<() => void>();
let installation: { collection: Collection; controller: AbortController; downloaded: number; bytes: number } | undefined;
let activeUses = 0;
let writing = false;
let reads = 0;
const initial = { status: bundledElder ? 'ready' : 'checking', downloaded: 0 } as const;
let snapshot: Record<Collection, CollectionResource> = {
    'focus-practice': { ...initial, bytes: bundledElder ? 0 : fileBytes('shared') + fileBytes('focus-practice') },
    'living-substrate': { ...initial, bytes: bundledElder ? 0 : fileBytes('shared') + fileBytes('living-substrate') },
};
const details: Partial<Record<Collection, string>> = {};

function publish(value: typeof snapshot) {
    snapshot = value;
    listeners.forEach(listener => listener());
}

export const getElderResources = () => snapshot;
export const subscribeElderResources = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
};
export const canRemoveElderResources = () => !bundledElder && (isAndroidApp || !!browserLock());

async function inspect(group: ResourceGroup) {
    if (!await caches.has(cacheName(group))) return { status: 'available', missingBytes: fileBytes(group) } as const;
    const store = await caches.open(cacheName(group));
    const paths = new Set((await store.keys()).map(request => request.url));
    const missingBytes = inventory!.groups[group].reduce((total, file) => total + (paths.has(url(file.file)) ? 0 : file.bytes), 0);
    if (paths.has(invalidMarker(group))) return { status: 'invalid', missingBytes } as const;
    const stamp = await store.match(marker(group));
    if (missingBytes === 0 && stamp && await stamp.text() === inventory!.pin) return { status: 'ready', missingBytes } as const;
    return { status: 'incomplete', missingBytes } as const;
}

export async function refreshElderResources() {
    if (bundledElder) return;
    const version = ++reads;
    try {
        if (!possible()) throw new Error('This browser cannot verify offline audio.');
        const [common, focus, living] = await Promise.all([inspect('shared'), inspect('focus-practice'), inspect('living-substrate')]);
        const statuses = [focus, living];
        const controller = isAndroidApp || !!navigator.serviceWorker?.controller;
        const next = { ...snapshot };
        for (const [index, collection] of collections.entries()) {
            const local = statuses[index];
            const complete = common.status === 'ready' && local.status === 'ready';
            const status: ResourceStatus = complete ? (controller ? 'ready' : 'unavailable') :
                local.status === 'invalid' || common.status === 'invalid' ? 'invalid' :
                    local.status !== 'available' || common.status === 'incomplete' ? 'incomplete' : 'available';
            next[collection] = { status, bytes: local.missingBytes + common.missingBytes, downloaded: 0,
                detail: complete && !controller ? 'Reload once the app finishes its offline setup.' : details[collection] };
        }
        if (installation) next[installation.collection] = { status: 'downloading', bytes: installation.bytes, downloaded: installation.downloaded };
        if (version === reads) publish(next);
    } catch {
        if (version === reads) publish({
            'focus-practice': { ...snapshot['focus-practice'], status: 'unavailable' },
            'living-substrate': { ...snapshot['living-substrate'], status: 'unavailable' },
        });
    }
}

class InvalidResource extends Error {}
async function verifiedFile(response: Response, file: ElderFile) {
    if (!response.ok) throw new Error('A recording was unavailable. Retry when connected.');
    const bytes = await response.arrayBuffer();
    if (bytes.byteLength !== file.bytes || bytes.byteLength > maximumFileBytes)
        throw new InvalidResource('A downloaded resource had the wrong size.');
    const sha = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
        .map(byte => byte.toString(16).padStart(2, '0')).join('');
    if (sha !== file.sha256) throw new InvalidResource('A downloaded resource did not match the verified edition.');
    return bytes;
}

async function fill(group: ResourceGroup, signal: AbortSignal, progress: (bytes: number) => void) {
    if ((await inspect(group)).status === 'ready') return;
    const store = await caches.open(cacheName(group));
    await store.delete(marker(group));
    await store.delete(invalidMarker(group));
    try {
        for (const file of inventory!.groups[group]) {
            signal.throwIfAborted();
            const path = url(file.file);
            const cached = await store.match(path);
            if (cached) {
                try { await verifiedFile(cached, file); continue; }
                catch { await store.delete(path); }
            }
            const requestUrl = isAndroidApp ? new URL(inventory!.folder + file.file, publicMediaRoot).href : path;
            const remote = await fetch(requestUrl, { signal, cache: 'no-store', redirect: 'error', credentials: isAndroidApp ? 'omit' : 'same-origin' });
            const data = await verifiedFile(remote, file);
            signal.throwIfAborted();
            await store.put(path, new Response(data, { headers: { 'Content-Type': file.file.endsWith('.flac') ? 'audio/flac' : 'application/json' } }));
            progress(data.byteLength);
        }
        signal.throwIfAborted();
        await store.put(marker(group), new Response(inventory!.pin));
    } catch (error) {
        if (error instanceof InvalidResource) await store.put(invalidMarker(group), new Response('invalid'));
        throw error;
    }
}

async function writeResources(operation: () => Promise<void>) {
    if (writing || activeUses) throw new Error('Finish the active journey or resource download first.');
    writing = true;
    try {
        const locks = browserLock();
        if (locks) return await locks.request(lockName, { ifAvailable: true }, async lock => {
            if (!lock) throw new Error('Resources are in use in another tab. Try again when that practice finishes.');
            await operation();
        });
        await operation();
    } finally { writing = false; }
}

export async function downloadElderCollection(collection: Collection) {
    if (bundledElder || !possible() || installation) return;
    const request = { collection, controller: new AbortController(), downloaded: 0, bytes: snapshot[collection].bytes };
    installation = request;
    delete details[collection];
    const updateProgress = (bytes: number) => {
        request.downloaded += bytes;
        publish({ ...snapshot, [collection]: { status: 'downloading', bytes: request.bytes, downloaded: request.downloaded } });
    };
    updateProgress(0);
    try {
        await writeResources(async () => {
            for (const group of required(collection)) await fill(group, request.controller.signal, updateProgress);
        });
    } catch (error) {
        details[collection] = request.controller.signal.aborted ? 'Download paused. Retry to finish.' :
            error instanceof InvalidResource ? error.message :
                error instanceof DOMException && error.name === 'QuotaExceededError' ? 'This browser ran out of storage. Free space and retry.' :
                    'Download could not finish. Check your connection and retry after other journeys finish.';
    } finally {
        installation = undefined;
        await refreshElderResources();
    }
}

export function cancelElderDownload(collection: Collection) {
    if (installation?.collection === collection) installation.controller.abort();
}

export async function removeElderCollection(collection: Collection) {
    if (!possible() || !canRemoveElderResources()) return;
    delete details[collection];
    try {
        await writeResources(async () => {
            await caches.delete(cacheName(collection));
            const other = collections.find(key => key !== collection)!;
            if (!await caches.has(cacheName(other))) await caches.delete(cacheName('shared'));
        });
    } catch (error) {
        details[collection] = error instanceof Error ? error.message : 'Could not remove these resources.';
    } finally { await refreshElderResources(); }
}

export async function holdElderCollection(collection: Collection, signal: AbortSignal) {
    if (bundledElder) {
        signal.throwIfAborted();
        return () => {};
    }
    if (!possible() || writing) throw new Error('Finish the collection download before starting.');
    async function ready() {
        const statuses = await Promise.all(required(collection).map(inspect));
        signal.throwIfAborted();
        if (statuses.some(group => group.status !== 'ready'))
            throw new Error('Complete the collection download before starting this journey.');
    }
    const locks = browserLock();
    if (!locks) {
        await ready();
        if (writing) throw new Error('Finish the collection download before starting.');
        activeUses++;
        let released = false;
        return () => { if (!released) { released = true; activeUses--; } };
    }
    return new Promise<() => void>((resolve, reject) => {
        const held = locks.request(lockName, { mode: 'shared', ifAvailable: true }, async lock => {
            if (!lock) throw new Error('Collection resources are being updated. Try again when the download finishes.');
            await ready();
            activeUses++;
            try { await new Promise<void>(release => resolve(release)); }
            finally { activeUses--; }
        });
        void held.catch(reject);
    });
}

export async function readInstalledElder(collection: Collection, file: string, signal: AbortSignal) {
    const group = inventory?.groups.shared.some(entry => entry.file === file) ? 'shared' : collection;
    if (!inventory?.groups[group].some(entry => entry.file === file)) return;
    // Capacitor serves the installed, build-verified file at the app's local origin.
    if (bundledElder) return fetch(url(file), { signal, cache: 'no-store', redirect: 'error' }).catch(() => undefined);
    if (!await caches.has(cacheName(group))) return;
    const store = await caches.open(cacheName(group));
    return store.match(url(file));
}

export async function markElderUnavailable(collection: Collection, file: string, corrupt: boolean) {
    const group = inventory?.groups.shared.some(entry => entry.file === file) ? 'shared' : collection;
    if (bundledElder) {
        const state: CollectionResource = { status: 'invalid', bytes: 0, downloaded: 0,
            detail: 'A recording could not be read. Reopen Breathward or check for an app update.' };
        publish(group === 'shared' ? { 'focus-practice': state, 'living-substrate': state }
            : { ...snapshot, [collection]: state });
        return;
    }
    if (!inventory || !await caches.has(cacheName(group))) return;
    const store = await caches.open(cacheName(group));
    await store.delete(marker(group));
    if (corrupt) {
        await store.delete(url(file));
        await store.put(invalidMarker(group), new Response('invalid'));
    }
    await refreshElderResources();
}
