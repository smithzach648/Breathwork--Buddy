import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

interface BreathwardDevice {
    saveText(options: { filename: string; text: string }): Promise<{ saved: boolean }>;
    openJson(): Promise<{ text?: string } | undefined>;
    saveEdition(options: { filename: string }): Promise<{ saved: boolean }>;
    shareEdition(options: { filename: string }): Promise<void>;
    setPlaybackActive(options: { active: boolean }): Promise<void>;
    minimize(): Promise<void>;
    addListener(event: 'back' | 'interruption', listener: () => void): Promise<PluginListenerHandle>;
}

export const isAndroidApp = import.meta.env.MODE === 'android' && Capacitor.getPlatform() === 'android'
    && globalThis.isSecureContext === true && globalThis.location?.origin === 'https://localhost';
export const androidDevice = registerPlugin<BreathwardDevice>('BreathwardDevice');
export const publicMediaRoot = 'https://smithzach648.github.io/Breathwork--Buddy/';

export async function chooseAndroidJson() {
    const result = await androidDevice.openJson();
    if (result?.text !== undefined) return new File([result.text], 'Breathward file.json', { type: 'application/json' });
}

export async function saveJson(filename: string, text: string) {
    if (isAndroidApp) return (await androidDevice.saveText({ filename, text })).saved;
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
}
