import { database } from './database';
import type { SessionResult } from '../types/domain';
import { normalizePreferences, validPreferences, type Preferences } from '../settings/preferences';
export async function loadPreferences(): Promise<Preferences> {
    const saved = await database.preferences.get('preferences');
    const defaults = normalizePreferences(saved);
    await database.preferences.put(defaults);
    return defaults;
}
export async function savePreferences(preferences: Preferences) {
    if (!validPreferences(preferences))
        throw new Error('Invalid preferences');
    await database.preferences.put(preferences);
}
export const repositories = { routines: database.routines, journal: database.journal, history: database.history };
export async function saveSessionResult(result: SessionResult) { return database.history.put(result); }
export async function recentSessions(limit = 30) { return database.history.orderBy('startedAt').reverse().limit(limit).toArray(); }
/**
 * Every Begin session ever recorded, newest first, via the routineId index —
 * so no-repeat can find the last completed Begin practice no matter how many
 * other sessions sit between it and today.
 */
export async function beginSessions() {
    const rows = await database.history.where('routineId').between('begin-', 'begin-\uffff').toArray();
    return rows.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}
