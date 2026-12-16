import { useState } from 'react';
import { exportDeviceData, importDeviceData, maxDeviceTransferBytes } from '../../storage/transfer';
import { chooseAndroidJson, isAndroidApp, saveJson } from '../../platform/android';

export function DeviceTransfer({ disabled }: { disabled: boolean }) {
    const [busy,setBusy]=useState(false), [message,setMessage]=useState('');
    const [prefs,setPrefs]=useState(false),[file,setFile]=useState<File>();
    async function save() {
        setBusy(true);setMessage('');
        try {
            if (await saveJson('breathward-device-transfer.json',await exportDeviceData())) setMessage('Device transfer saved.');
        } catch (error) { setMessage(error instanceof Error ? error.message : 'The transfer could not be saved.'); }
        finally {setBusy(false);}
    }
    async function load() {
        if(!file)return;
        setBusy(true);setMessage('');
        try {
            if (file.size > maxDeviceTransferBytes) throw new Error('Choose a transfer under 16 MB.');
            const result=await importDeviceData(await file.text(),prefs);
            setFile(undefined);
            if(result.preferences) location.reload();
            else setMessage(`${result.routines} routines and ${result.entries} journal entries added. ${result.skipped} existing records kept.`);
        } catch (error) {setMessage(error instanceof Error ? error.message : 'The transfer could not be imported.');}
        finally {setBusy(false);}
    }
    async function chooseNativeFile() {
        setBusy(true); setMessage('');
        try {
            const selected = await chooseAndroidJson();
            if (selected) setFile(selected);
        } catch (error) {
            setMessage(error instanceof Error ? error.message : 'The file could not be opened.');
        } finally { setBusy(false); }
    }
    return <section className="panel">
        <h2>Move to another device</h2>
        <p>Transfer saved routines, preferences, affirmations and journal entries between the web and Android apps.
            Keep the readable transfer file somewhere private. Downloaded collections, history, audio files and unsaved drafts stay on their original device.</p>
        <button type="button" disabled={disabled||busy} onClick={()=>void save()}>Save device transfer</button>
        <details><summary>Import a device transfer or journal</summary>
            {isAndroidApp ? <button type="button" disabled={disabled||busy} onClick={()=>void chooseNativeFile()}>Choose a Breathward file</button>
                : <label>Choose a Breathward file <input type="file" accept=".json,application/json"
                    disabled={disabled||busy} onChange={event=>{setFile(event.currentTarget.files?.[0]);event.currentTarget.value='';}}/></label>}
            {file&&<p>{file.name}</p>}
            <label className="theme"><input type="checkbox" checked={prefs} disabled={disabled||busy}
                onChange={event=>setPrefs(event.target.checked)}/>Replace this device’s preferences</label>
            <button type="button" disabled={disabled||busy||!file} onClick={()=>void load()}>Import selected file</button>
            <p>Existing routines and journal entries with matching IDs stay in place.</p>
        </details>
        {message&&<p role="status">{message}</p>}
    </section>;
}
