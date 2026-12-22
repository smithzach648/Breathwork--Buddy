import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Begin } from '../features/begin/Begin';
import {
    allowedPatterns, beginCandidateId, beginCandidates, beginConfig, dayPart,
    dealBegin, defaultIntention, lastCompletedBeginId,
} from '../features/begin/picker';
import { createSnapshot } from '../session/config';
import { defaultPreferences } from '../settings/preferences';

const at = (hour: number, minute = 0) => new Date(2026, 11, 22, hour, minute);
const everyRandom = [0, 0.25, 0.5, 0.75, 0.999];

describe('Begin picker', () => {
    it('knows the day parts, including the pre-shift dawn', () => {
        expect(dayPart(at(4, 30))).toBe('dawn');
        expect(dayPart(at(3, 29))).toBe('night');
        expect(dayPart(at(7))).toBe('morning');
        expect(dayPart(at(13))).toBe('afternoon');
        expect(dayPart(at(19))).toBe('evening');
        expect(dayPart(at(23))).toBe('night');
        expect(defaultIntention('dawn')).toBe('wake');
        expect(defaultIntention('evening')).toBe('settle');
    });

    it('never deals hormesis, power breathing, or journeys', () => {
        for (const candidate of beginCandidates) {
            expect(['box', 'coherent', 'calm', '478']).toContain(candidate.pattern);
            expect(candidate.id).not.toMatch(/hormesis|power|journey|focus-practice|living/);
        }
    });

    it('deals only gentle waking patterns at dawn, even when asked to wake', () => {
        for (const random of everyRandom) {
            for (const intention of [undefined, 'wake', 'settle', 'let-go', 'focus'] as const) {
                const dealt = dealBegin({ at: at(4, 30), intention, random: () => random });
                expect(dealt.pattern).not.toBe('478');
                expect(['box', 'coherent', 'calm']).toContain(dealt.pattern);
            }
        }
        expect(allowedPatterns('dawn', 'wake')).toEqual(['box', 'coherent']);
    });

    it('settles in the evening and at night unless wake/focus is explicit', () => {
        for (const random of everyRandom) {
            expect(dealBegin({ at: at(20), random: () => random }).pattern).not.toBe('box');
            expect(dealBegin({ at: at(23), random: () => random }).pattern).not.toBe('box');
        }
        expect(allowedPatterns('evening', 'wake')).toEqual(['box', 'coherent']);
        expect(allowedPatterns('evening', 'focus')).toContain('box');
    });

    it('honours intention and duration bounds', () => {
        for (const minutes of [5, 10, 20] as const) {
            const dealt = dealBegin({ at: at(13), intention: 'focus', minutes, random: () => 0 });
            expect(dealt.intention).toBe('focus');
            expect(dealt.minutes).toBe(minutes);
            expect(dealt.meditationMinutes).toBe({ 5: 3, 10: 6, 20: 13 }[minutes]);
            expect(dealt.breathCycles).toBeGreaterThan(0);
        }
        const wake = dealBegin({ at: at(13), intention: 'wake', random: () => 0.999 });
        expect(['box', 'coherent']).toContain(wake.pattern);
    });

    it('does not repeat the last dealt practice when an alternative exists', () => {
        const first = dealBegin({ at: at(13), intention: 'settle', random: () => 0 });
        for (const random of everyRandom) {
            const next = dealBegin({ at: at(13), intention: 'settle', avoidIds: [first.id], random: () => random });
            expect(next.id).not.toBe(first.id);
        }
        expect(beginCandidateId(`begin-${first.id}`)).toBe(first.id);
        expect(beginCandidateId('quick-reset')).toBeUndefined();
    });

    it('deals only the upgraded Settle and Widen environments, never legacy landscapes', () => {
        for (const candidate of beginCandidates) {
            expect(['r21-10', 'r21-12']).toContain(candidate.scene);
            expect(['Settle', 'Widen']).toContain(candidate.sceneName);
        }
        for (const hour of [4, 8, 13, 19, 23]) {
            for (const random of everyRandom) {
                const dealt = dealBegin({ at: at(hour), random: () => random });
                expect(['r21-10', 'r21-12']).toContain(dealt.scene);
                const config = beginConfig(dealt, defaultPreferences());
                const meditation = config.kind === 'routine'
                    ? config.routine.stages.find(stage => stage.kind === 'meditation') : undefined;
                expect(meditation?.kind === 'meditation' && meditation.sound?.acoustic?.scene).toBe(dealt.scene);
                expect(meditation?.kind === 'meditation' && meditation.sound?.acoustic?.version)
                    .toBe('acoustic-environment.2');
            }
        }
    });

    it('respects a silent meditation preference instead of overriding it', () => {
        const prefs = defaultPreferences();
        prefs.meditation.acousticScene = 'off';
        const dealt = dealBegin({ at: at(19), random: () => 0 });
        const config = beginConfig(dealt, prefs);
        const meditation = config.kind === 'routine'
            ? config.routine.stages.find(stage => stage.kind === 'meditation') : undefined;
        expect(meditation?.kind === 'meditation' && meditation.audioPolicy).toBe('silent');
        expect(meditation?.kind === 'meditation' && meditation.sound).toBeUndefined();
    });

    it('no-repeat ignores cancelled practices and finds the last completed Begin', () => {
        const rows = [
            { routineId: 'begin-calm-r21-10', outcome: 'cancelled' },
            { routineId: 'quick-reset', outcome: 'completed' },
            ...Array.from({ length: 25 }, () => ({ routineId: 'box', outcome: 'completed' })),
            { routineId: 'begin-box-r21-12', outcome: 'completed' },
            { routineId: 'begin-coherent-r21-10', outcome: 'completed' },
        ];
        expect(lastCompletedBeginId(rows)).toBe('box-r21-12');
        expect(lastCompletedBeginId([{ routineId: 'begin-calm-r21-10', outcome: 'cancelled' }])).toBeUndefined();
        expect(lastCompletedBeginId([])).toBeUndefined();
    });

    it('compiles into a breathwork + meditation routine near the chosen duration', () => {
        for (const minutes of [5, 10, 20] as const) {
            const dealt = dealBegin({ at: at(4, 30), minutes, random: () => 0.5 });
            const snapshot = createSnapshot(beginConfig(dealt, defaultPreferences()));
            expect(snapshot.config.kind).toBe('routine');
            expect(snapshot.plannedDurationSeconds).toBeGreaterThan(minutes * 60 - 60);
            expect(snapshot.plannedDurationSeconds).toBeLessThan(minutes * 60 + 90);
            expect(snapshot.stages.some(stage => stage.phase === 'meditation')).toBe(true);
            expect(snapshot.stages.some(stage => stage.phase === 'retention')).toBe(false);
        }
    });
});

describe('Begin card', () => {
    it('deals on one cold press, shows the practice, and offers no reshuffle', async () => {
        const onStart = vi.fn(async (_config: import('../session/config').PracticeConfig) => {});
        render(<Begin preferences={defaultPreferences()} onStart={onStart}
            now={() => at(4, 30)} random={() => 0} />);
        fireEvent.click(screen.getByRole('button', { name: /^Begin/ }));
        expect(screen.getByRole('button', { name: /Jump in/ })).toBeTruthy();
        expect(screen.queryByRole('button', { name: /reshuffle|another|again/i })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: /Jump in/ }));
        expect(onStart).toHaveBeenCalledTimes(1);
        const config = onStart.mock.calls[0][0];
        expect(config.kind).toBe('routine');
        expect(config.kind === 'routine' && config.routine.id).toMatch(/^begin-/);
    });

    it('shows a helpful error and allows retry when audio startup fails', async () => {
        const onStart = vi.fn()
            .mockRejectedValueOnce(new Error('Audio could not start. Check sound is allowed, then try again.'))
            .mockResolvedValue(undefined);
        render(<Begin preferences={defaultPreferences()} onStart={onStart}
            now={() => at(19)} random={() => 0} />);
        fireEvent.click(screen.getByRole('button', { name: /^Begin/ }));
        fireEvent.click(screen.getByRole('button', { name: /Jump in/ }));
        await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/Audio could not start/));
        fireEvent.click(screen.getByRole('button', { name: /Try again/ }));
        await waitFor(() => expect(onStart).toHaveBeenCalledTimes(2));
    });

    it('lets intention and duration chips shape the deal without requiring them', () => {
        render(<Begin preferences={defaultPreferences()} onStart={vi.fn(async () => {})}
            now={() => at(20)} random={() => 0} />);
        fireEvent.click(screen.getByRole('button', { name: 'Let go' }));
        fireEvent.click(screen.getByRole('button', { name: '5 min' }));
        fireEvent.click(screen.getByRole('button', { name: /^Begin/ }));
        expect(screen.getByText('~5 min')).toBeTruthy();
        expect(screen.getByText('Let go')).toBeTruthy();
    });
});
