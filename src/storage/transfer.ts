import { validPreferences, normalizePreferences } from '../settings/preferences';
import { validateRoutine } from '../routines/model';
import type { JournalEntry } from '../journal/types';
import type { Routine } from '../types/domain';
import { database, type BuddyDatabase } from './database';

export const maxDeviceTransferBytes = 16 * 1024 * 1024;
const format = 'breathward-device-transfer/1';
const isDate = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value));
function verifyJournal(value: JournalEntry) {
    if (!value || typeof value.id !== 'string' || !/^[A-Za-z0-9_/-]{1,128}$/.test(value.id) ||
        !isDate(value.createdAt) || !isDate(value.updatedAt) ||
        typeof value.text !== 'string' || value.text.length > 30000 ||
        [value.title, value.feeling, value.sessionId, value.sessionName].some(v => v !== undefined && (typeof v !== 'string' || v.length > 200)))
        throw new Error('A journal entry has an unsupported format.');
    const {id, createdAt, updatedAt, text, title, feeling, sessionId, sessionName}=value;
    return {id, createdAt, updatedAt, text, title, feeling, sessionId, sessionName};
}
function uniqueIds(rows: {id:string}[]) {
    if(new Set(rows.map(row=>row.id)).size!==rows.length)throw new Error('The file contains duplicate record IDs.');
}
export async function exportDeviceData(db: BuddyDatabase = database) {
    return db.transaction('r', db.preferences, db.routines, db.journal, async () => {
        const [prefs, routines, journal] = await Promise.all([db.preferences.get('preferences'), db.routines.toArray(), db.journal.toArray()]);
        routines.forEach(validateRoutine);
        const output = JSON.stringify({ format, preferences: normalizePreferences(prefs), routines, journal: journal.map(verifyJournal) });
        if (new TextEncoder().encode(output).length > maxDeviceTransferBytes) throw new Error('This device transfer exceeds 16 MB. Export routines and journal separately.');
        return output;
    });
}
export async function importDeviceData(input: string, replacePreferences: boolean, db: BuddyDatabase = database) {
    if (new TextEncoder().encode(input).length > maxDeviceTransferBytes) throw new Error('Choose a transfer under 16 MB.');
    const data = JSON.parse(input);
    const legacy = data?.format === 'breathward-journal.1';
    if (!data || (!legacy && data.format !== format)) throw new Error('Choose a Breathward device transfer or journal export.');
    const journal: JournalEntry[] = legacy ? data.entries : data.journal;
    const routines: Routine[] = legacy ? [] : data.routines;
    if (!Array.isArray(journal) || !Array.isArray(routines) || journal.length > 10000 || routines.length > 2000)
        throw new Error('The transfer has an unsupported number of records.');
    const entries = journal.map(verifyJournal);
    routines.forEach(validateRoutine);
    uniqueIds(entries);
    uniqueIds(routines);
    const prefs = legacy ? undefined : normalizePreferences(data.preferences);
    if (prefs && !validPreferences(data.preferences)) throw new Error('The transfer has unsupported preferences.');
    return db.transaction('rw', db.preferences, db.routines, db.journal, async () => {
        const [savedRoutines, savedJournal] = await Promise.all([
            db.routines.bulkGet(routines.map(r => r.id)), db.journal.bulkGet(entries.map(e => e.id)),
        ]);
        const newRoutines = routines.filter((_, i) => !savedRoutines[i]);
        const newEntries = entries.filter((_, i) => !savedJournal[i]);
        await db.routines.bulkAdd(newRoutines);
        await db.journal.bulkAdd(newEntries);
        if (replacePreferences && prefs) await db.preferences.put(prefs);
        return { routines: newRoutines.length, entries: newEntries.length,
            skipped: routines.length + entries.length - newRoutines.length - newEntries.length, preferences: !!(replacePreferences && prefs) };
    });
}
