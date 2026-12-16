import {DeviceTransfer} from './DeviceTransfer';
import {AndroidPrivacy} from './AndroidPrivacy';
import {MeditationAudio} from '../meditation/Meditation';
import {APP_RELEASE} from '../../shared/release';
import {RecoverySoundPicker,PracticeSoundPreview} from '../practice/PracticeSoundPreview';
import type {PracticeRuntime} from '../../session/runtime';
import {hormesisConfig} from '../../session/hormesis';
import {PracticeNarrationControl} from '../practice/PracticeNarrationControl';
import type { Theme } from '../../settings/preferences';
import type { LegacyStatus } from '../../storage/legacy';
import type { Preferences } from '../../settings/preferences';
import { MediaSettings } from '../../media/MediaSettings';
import type { BackgroundController } from '../../media/background';
import {JourneyMixControls} from '../meditation-suite/JourneyMixControls';
import {normalizeMix,type ListenerMix} from '../../meditation-suite/mix';
interface Props {
    runtime?:PracticeRuntime;
    theme: Theme;
    volumes: Preferences['volumes'];
    ready: boolean;
    saving: boolean;
    storageFailed: boolean;
    legacy: LegacyStatus;
    onThemeChange: (theme: Theme) => void;
    onVolumeChange: (bus: 'master' | 'voice' | 'breath' | 'ambience', value: number) => void;
    preferences: Preferences;
    onPreferencesChange: (p: Preferences) => void;
    background?: BackgroundController;
    running: boolean;
    liveJourneyMix?:ListenerMix;
    onJourneyMixChange?:(mix:ListenerMix)=>void;
}
export function Settings({ runtime,theme, volumes, ready, saving, storageFailed, legacy, onThemeChange, onVolumeChange, preferences, onPreferencesChange, background, running,liveJourneyMix,onJourneyMixChange }: Props) {
    function slider(bus:'master'|'voice'|'breath'|'ambience', label:string) {
      return <label className="volume-control">
        <span>{label} <output>{Math.round(volumes[bus] * 100)}%</output></span>
        <input type="range" min="0" max="1" step="0.01" aria-label={label+' volume'} value={volumes[bus]} onChange={e => onVolumeChange(bus, Number(e.target.value))}/>
      </label>;
    }
    return <>
    <p className="eyebrow">MAKE YOURSELF AT HOME</p><h1>Settings</h1>
    <section className="panel"><h2>Appearance</h2><p>Choose what feels comfortable.</p>
      <fieldset disabled={!ready || saving}><legend className="sr-only">Theme</legend>
        {(['system', 'light', 'dark'] as const).map(value => <label className="theme" key={value}>
          <input type="radio" name="theme" checked={theme === value} onChange={() => onThemeChange(value)}/>
          {value === 'system' ? 'Follow device' : value === 'light' ? 'Light' : 'Dark'}
        </label>)}
      </fieldset>
    </section>
    <section className="panel"><h2>General audio</h2>
      <fieldset disabled={!ready}>{slider('master','Master')}</fieldset>
    </section>
    <section className="panel"><h2>Breathwork</h2>
      <fieldset disabled={!ready}>{slider('voice','Voice')}{slider('breath','Breath')}{slider('ambience','Background')}
        {([['breathSounds', 'Breath sounds'], ['spokenBreath', 'Spoken breath cues'], ['generalVoice', 'General voice guidance'], ['ducking', 'Lower background during voice guidance']] as const).map(([key, label]) => <label className="theme" key={key}><input type="checkbox" checked={preferences.guidance[key]} onChange={e => onPreferencesChange({ ...preferences, guidance: { ...preferences.guidance, [key]: e.target.checked } })}/>{label}</label>)}
      </fieldset>
      <PracticeNarrationControl value={preferences.practiceNarration??'full'} disabled={!ready} running={running} onChange={practiceNarration=>onPreferencesChange({...preferences,practiceNarration})}/>
      <RecoverySoundPicker value={preferences.recoveryHoldSound??'chords'} disabled={!ready} onChange={recoveryHoldSound=>onPreferencesChange({...preferences,recoveryHoldSound})}/>
      {!running&&<PracticeSoundPreview config={hormesisConfig('foundation')} runtime={runtime} preferences={preferences} disabled={!ready}/>}
    </section>
    <section className="panel"><h2>Meditation soundscapes</h2>
      <fieldset disabled={!ready}>
        <legend className="sr-only">Meditation sound</legend>
        <MeditationAudio settings preferences={preferences} onChange={onPreferencesChange} runtime={runtime}
          running={running&&runtime?.getState().session.stage?.phase==='meditation'} busy={running}/>
      </fieldset>
    </section>
    <section className="panel suite-setup"><h2>Authored journeys</h2>
      <p>Choose preparation and narration options when opening a journey.</p>
      <details><summary>Journey sound balance</summary><JourneyMixControls mix={liveJourneyMix??normalizeMix(preferences.journeyMix)} disabled={!ready} onChange={journeyMix=>{onJourneyMixChange?.(journeyMix);onPreferencesChange({...preferences,journeyMix});}}/></details>
    </section>
    {ready && <MediaSettings preferences={preferences} onChange={onPreferencesChange} controller={background} running={running}/>}
    <section className="panel"><h2>App version</h2><p>Breathward {APP_RELEASE.version} · <time dateTime={APP_RELEASE.date}>November 22, 2026</time></p><details><summary>What changed</summary><p>{APP_RELEASE.title}</p><ul>{APP_RELEASE.changes.map(change=><li key={change}>{change}</li>)}</ul></details></section>
    <DeviceTransfer disabled={!ready||running||saving}/>
    <AndroidPrivacy/>
    <section className="panel"><h2>On this device</h2>
      <p>{ready ? 'Preferences are saved locally.' : storageFailed ? 'Local storage is unavailable.' : 'Connecting to local storage…'}</p>
      <p>{legacy === 'present' ? 'Your legacy Breathwork Buddy data was found and remains untouched. Migration will be offered in a later phase.' : legacy === 'unavailable' ? 'Legacy data could not be checked in this browser.' : 'No legacy Breathwork Buddy data was detected on this origin.'}</p>
    </section>
  </>;
}
