import { expect, it } from 'vitest';
import { templateRoutine } from '../routines/templates';
import { defaultPreferences } from '../settings/preferences';
import { BuddyDatabase } from '../storage/database';
import { exportDeviceData, importDeviceData } from '../storage/transfer';

const date = '2026-12-06T15:00:00.000Z';
const note = { id: 'sample-note', text: 'Original note', createdAt: date, updatedAt: date };

it('moves local device data, keeps existing IDs, and replaces preferences only when selected', async () => {
    const source = new BuddyDatabase(`transfer-source-${crypto.randomUUID()}`);
    const target = new BuddyDatabase(`transfer-target-${crypto.randomUUID()}`);
    try {
        const routine = templateRoutine('custom');
        await source.routines.add(routine);
        await source.journal.add(note);
        await source.preferences.put({ ...defaultPreferences(), theme: 'dark' });
        await target.journal.add({ ...note, text: 'Keep this edited note' });
        await target.preferences.put({ ...defaultPreferences(), theme: 'light' });
        const file = await exportDeviceData(source);
        expect(await importDeviceData(file, false, target)).toEqual({ routines: 1, entries: 0, skipped: 1, preferences: false });
        expect(await target.routines.get(routine.id)).toEqual(routine);
        expect(await target.journal.get(note.id)).toMatchObject({ text: 'Keep this edited note' });
        expect(await target.preferences.get('preferences')).toMatchObject({ theme: 'light' });
        expect(await importDeviceData(file, true, target)).toEqual({ routines: 0, entries: 0, skipped: 2, preferences: true });
        expect(await target.preferences.get('preferences')).toMatchObject({ theme: 'dark' });
    } finally {
        await source.delete();
        await target.delete();
    }
});

it('imports legacy journal exports and disallows partially valid or duplicate records', async () => {
    const target = new BuddyDatabase(`transfer-legacy-${crypto.randomUUID()}`);
    try {
        const legacy = (entries: unknown[]) => JSON.stringify({ format: 'breathward-journal.1', entries });
        await expect(importDeviceData(legacy([note, { ...note, id: 'invalid', updatedAt: 'wrong' }]), false, target)).rejects.toThrow(/unsupported/);
        await expect(importDeviceData(legacy([note, note]), false, target)).rejects.toThrow(/duplicate/);
        expect(await target.journal.count()).toBe(0);
        expect(await importDeviceData(legacy([note]), true, target)).toEqual({ routines: 0, entries: 1, skipped: 0, preferences: false });
    } finally {
        await target.delete();
    }
});
