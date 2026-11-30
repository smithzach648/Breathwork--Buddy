const key = 'breathward.authored-elder-voice/1';

export function readElderVoice(storage: Storage, defaultLevel: number) {
    try {
        const raw = storage.getItem(key);
        if (raw === null) return defaultLevel;
        const level: unknown = JSON.parse(raw);
        if (typeof level === 'number' && Number.isFinite(level) && level >= 0 && level <= 1) return level;
    } catch { /* The default is available when private storage is disabled. */ }
    return defaultLevel;
}

export function saveElderVoice(storage: Storage, level: number) {
    if (Number.isFinite(level) && level >= 0 && level <= 1) storage.setItem(key, JSON.stringify(level));
}
