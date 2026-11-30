import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { App } from '../app/App';
import type { AuthoredStatus } from '../audio/acoustic/r21/authored/protocol';
import type { PreviewState } from '../audio/acoustic/r21/protocol';
import { PracticeRuntime, type RuntimeAudio } from '../session/runtime';
import { WakeLockController } from '../session/wake-lock';
import { FakeTiming } from './fake-time';

vi.mock('../audio/acoustic/r21/feature', () => ({
    integratedPreviewAvailable: true, integratedPreviewBuild: true,
    integratedApplicationAvailable: false, integratedApplicationBuild: false,
}));
const sw = vi.hoisted(() => ({ update: vi.fn() }));
vi.mock('virtual:pwa-register/react', () => ({
    useRegisterSW: () => ({ needRefresh: [true], offlineReady: [true], updateServiceWorker: sw.update }),
}));

it('guards PWA updates and sibling/legacy controls while the authored owner is active or paused', async () => {
    const timing = new FakeTiming();
    let authored: AuthoredStatus = { status: 'idle', eligibleEvents: 0, cancelledEvents: 0 };
    const integratedPreview: PreviewState = { status: 'idle', elapsed: 0, level: 1 };
    let publish = () => {};
    const startAuthored = vi.fn(async () => { authored = { ...authored, status: 'preparing' }; publish(); });
    const leaveAuthored = vi.fn(() => { authored = { ...authored, status: 'idle' }; publish(); });
    const startIntegratedPreview = vi.fn(async () => {});
    const audio: RuntimeAudio = {
        enter: vi.fn(), cancelStage: vi.fn(), cancelSession: vi.fn(), unlock: vi.fn(async () => {}),
        setPreferences: vi.fn(), resynchronize: vi.fn(),
        diagnostics: () => ({ scheduled: 0, skipped: 0, failures: [], playing: 0, state: 'running', authored, integratedPreview }),
        subscribe: listener => { publish = listener; return () => {}; },
        leaveAuthored, startAuthored, startIntegratedPreview,
    };
    const runtime = new PracticeRuntime(timing, timing, audio, new WakeLockController(undefined, () => true));
    history.replaceState(null, '', '#meditate');
    const view = render(<App runtime={runtime} />);
    try {
        await screen.findByRole('heading', { name: 'Authored Transport Evaluation' });
        const [previewStart, authoredStart] = screen.getAllByRole('button', { name: 'Start' });
        fireEvent.click(authoredStart);
        expect(startAuthored).toHaveBeenCalledOnce();
        expect(previewStart).toBeDisabled();
        expect(screen.queryByRole('button', { name: 'Update app' })).toBeNull();
        act(() => { authored = { ...authored, status: 'paused', resumeAvailable: true }; publish(); });
        expect(screen.getByRole('button', { name: 'Resume' })).toBeEnabled();
        expect(screen.queryByRole('button', { name: 'Update app' })).toBeNull();
        act(() => { runtime.startIntegratedPreview('maps-and-margins'); });
        expect(startIntegratedPreview).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Home' }));
        await waitFor(() => expect(leaveAuthored).toHaveBeenCalled());
        fireEvent.click(screen.getByRole('button', { name: 'Update app' }));
        expect(sw.update).toHaveBeenCalledWith(true);
    } finally {
        view.unmount();
        history.replaceState(null, '', '/');
    }
});
