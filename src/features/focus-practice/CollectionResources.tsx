import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Collection } from '../../audio/acoustic/r21/authored/independent';
import { bundledElder, cancelElderDownload, canRemoveElderResources, downloadElderCollection, getElderResources,
    refreshElderResources, removeElderCollection, subscribeElderResources } from '../../audio/acoustic/r21/authored/offline-resources';

export const collectionNames = { 'focus-practice': 'Focus Practice', 'living-substrate': 'Living Substrate' } as const;
const labels = {
    checking: 'Checking resources', available: 'Available to download', downloading: 'Download in progress',
    incomplete: 'Download incomplete', invalid: 'Invalid resources', ready: 'Ready offline', unavailable: 'Offline resources unavailable',
} as const;
const mb = (bytes: number) => (bytes / 1_000_000).toFixed(1) + ' MB';

export function useCollectionResources() {
    const resources = useSyncExternalStore(subscribeElderResources, getElderResources);
    useEffect(() => {
        const refresh = () => { void refreshElderResources(); };
        refresh();
        window.addEventListener('focus', refresh);
        document.addEventListener('visibilitychange', refresh);
        navigator.serviceWorker?.addEventListener('controllerchange', refresh);
        return () => {
            window.removeEventListener('focus', refresh);
            document.removeEventListener('visibilitychange', refresh);
            navigator.serviceWorker?.removeEventListener('controllerchange', refresh);
        };
    }, []);
    return resources;
}

export function ResourceControls({ collection, management = false }: { collection: Collection; management?: boolean }) {
    const resources = useCollectionResources();
    const [confirmRemoval, setConfirmRemoval] = useState(false);
    const { status, downloaded, bytes, detail } = resources[collection];
    const busy = Object.values(resources).some(resource => resource.status === 'downloading');
    const retry = !bundledElder && (status === 'incomplete' || status === 'invalid');
    return <div className="collection-resources">
        {management && <h3>{collectionNames[collection]}</h3>}
        <p role="status" className="resource-status">{bundledElder && status === 'ready' ? 'Narration included · Ready offline' : labels[status]}{(status === 'available' || retry) && bytes > 0 && ' · ' + mb(bytes) + ' to download'}</p>
        {detail && <p className="muted">{detail}</p>}
        {status === 'downloading' && <>
            <progress max={Math.max(1, bytes)} value={Math.min(downloaded, bytes)} aria-label={collectionNames[collection] + ' download progress'}/>
            <p>{mb(downloaded)} downloaded</p>
            <button onClick={() => cancelElderDownload(collection)}>Pause download</button>
        </>}
        {(status === 'available' || retry) && <button disabled={busy} onClick={() => void downloadElderCollection(collection)}>
            {retry ? 'Retry download' : 'Download ' + collectionNames[collection]}
        </button>}
        {management && (status === 'ready' || retry) && canRemoveElderResources() &&
            (confirmRemoval ? <div className="practice-actions">
                <button disabled={busy} onClick={() => { setConfirmRemoval(false); void removeElderCollection(collection); }}>Remove downloaded audio</button>
                <button onClick={() => setConfirmRemoval(false)}>Keep audio</button>
            </div> : <button disabled={busy} onClick={() => setConfirmRemoval(true)}>Remove {collectionNames[collection]} audio</button>)}
    </div>;
}

export function OfflineResources() {
    return <section className="panel" aria-labelledby="offline-resources-heading">
        <h2 id="offline-resources-heading">Offline journeys</h2>
        <p>{bundledElder ? 'The Android installation includes both journey collections and their narration.'
            : 'Download the collections you use. They share preparation recordings. Downloads stay on this device and can be downloaded again after storage is cleared.'}</p>
        <ResourceControls collection="focus-practice" management/>
        <ResourceControls collection="living-substrate" management/>
    </section>;
}
