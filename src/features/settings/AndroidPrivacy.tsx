import { isAndroidApp } from '../../platform/android';
import { bundledElder } from '../../audio/acoustic/r21/authored/offline-resources';

export function AndroidPrivacy() {
    if (!isAndroidApp) return null;
    return <section className="panel">
        <h2>Privacy on Android</h2>
        <p>Breathward stores your journal, preferences, affirmations, routines and practice history in this app on your device.
            There are no accounts, ads or analytics. Android backup is disabled for the app.</p>
        <p>{bundledElder ? 'When you save or share a standalone edition' : 'When you choose to download a collection or save or share a standalone edition'}, Breathward requests audio from its GitHub Pages host.
            The host receives ordinary connection information such as your IP address. These requests carry no journal or practice records.</p>
        <p>Files you save or share go to the destination you choose. Clearing app storage or uninstalling removes data stored inside the app.
            Saved files outside the app are managed through Android Files or their chosen destination.</p>
    </section>;
}
