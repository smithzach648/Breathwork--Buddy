import { integratedApplicationAvailable } from '../../audio/acoustic/r21/feature';
import { useState } from 'react';
import { androidDevice, isAndroidApp } from '../../platform/android';

declare const __PRIVATE_CANONICAL_AUDIO__: Record<string, { file: string; bytes: number; durationSeconds: number }>;

export function CanonicalAudio({ journey }: { journey: string }) {
    const [busy, setBusy] = useState(false), [message, setMessage] = useState('');
    const edition = integratedApplicationAvailable && typeof __PRIVATE_CANONICAL_AUDIO__ !== 'undefined' && __PRIVATE_CANONICAL_AUDIO__[journey];
    if (!edition) return null;
    const { file, bytes, durationSeconds } = edition;
    async function androidExport(share: boolean) {
        setBusy(true);setMessage('');
        try {
            if (share) await androidDevice.shareEdition({ filename: file });
            else if ((await androidDevice.saveEdition({ filename: file })).saved) setMessage('MP3 saved to your chosen folder.');
        } catch (error) { setMessage(error instanceof Error ? error.message : 'The recording could not be exported.'); }
        finally { setBusy(false); }
    }
    return <details className="authored-options">
        <summary>Export as audio</summary>
        <p>Save a fixed Guided edition with Elder and 5–5 breathing. This MP3 has its own settings and includes the complete return.
            Pause and resume in your media player. The app’s visual cues, Natural override and practice history are available during live practice.</p>
        {isAndroidApp ? <>
            <div className="practice-actions">
                <button type="button" disabled={busy} onClick={()=>void androidExport(false)}>Save stereo MP3 · {durationSeconds / 60} min</button>
                <button type="button" disabled={busy} onClick={()=>void androidExport(true)}>Share MP3</button>
            </div>
            <p className="muted">{(bytes/1_000_000).toFixed(1)} MB. The first save or share uses an internet connection.</p>
            {(busy||message)&&<p role="status">{busy?'Preparing the recording…':message}</p>}
        </> : <>
            <a className="button" href={import.meta.env.BASE_URL + 'listen/' + file} download={file}>
                Save stereo MP3 · {durationSeconds / 60} min · {(bytes / 1_000_000).toFixed(1)} MB
            </a>
            <p className="muted">Your browser shows download progress. Once saved, the file can play offline in an ordinary media player.</p>
        </>}
    </details>;
}
