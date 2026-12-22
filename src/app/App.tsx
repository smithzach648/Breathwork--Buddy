import {androidDevice,isAndroidApp} from '../platform/android';
import {SessionSoundControls} from '../features/settings/SessionSoundControls';
import {RoutineDesigner} from '../features/routines/RoutineDesigner';
import type {RoutineTemplateId} from '../routines/templates';
import { useEffect, useState, useRef, useSyncExternalStore } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { defaultPreferences, type Theme } from '../settings/preferences';
import { loadPreferences, savePreferences } from '../storage/repositories';
import { detectLegacyData } from '../storage/legacy';
import { Navigation, pages, type Page } from '../components/Navigation';
import { Home } from '../features/home/Home';
import { Practice } from '../features/practice/Practice';
import { Journal, type ReflectionRequest } from '../features/journal/Journal';
import { History } from '../features/history/History';
import { Settings } from '../features/settings/Settings';
import { createBrowserRuntime, canActivateUpdate, type PracticeRuntime } from '../session/runtime';
import type { Preferences } from '../settings/preferences';
import { Routines } from '../features/routines/Routines';
import { routineRepository } from '../routines/repository';
import { Meditation } from '../features/meditation/Meditation';
import { MeditationChoices, type MeditationSurface } from '../features/meditation/MeditationChoices';
import { QuickReset } from '../features/reset/QuickReset';
import type { PracticeConfig } from '../session/config';
import { Meditate } from '../features/meditation-suite/Meditate';
import { IntegratedPreview } from '../features/meditation-suite/IntegratedPreview';
import { AuthoredEvaluation } from '../features/meditation-suite/AuthoredEvaluation';
import { authoredActive } from '../audio/acoustic/r21/authored/protocol';
import { integratedApplicationAvailable, integratedApplicationBuild, integratedPreviewAvailable } from '../audio/acoustic/r21/feature';
import { previewActive } from '../audio/acoustic/r21/protocol';
import {Icon} from '../components/Icon';
import {PracticeLibrary} from '../features/library/PracticeLibrary';
import {readLibrary,saveLibrary,type PracticeCard,type Category,type LibraryState} from '../features/library/catalog';
import {QuickRoutines} from '../features/routines/QuickRoutines';
import {SimpleRoutineBuilder} from '../features/routines/SimpleRoutineBuilder';
import type {PatternId} from '../session/config';
import type {JourneyId} from '../meditation-suite/model';
import {formatDuration} from '../shared/format';
import { FocusHistory, FocusPractice, focusVisible } from '../features/focus-practice/FocusPractice';
import { elderCombinedPreview } from '../audio/acoustic/r21/authored/elder-pack';
import { OfflineResources } from '../features/focus-practice/CollectionResources';
import type { Collection } from '../audio/acoustic/r21/authored/independent';
import type { FocusResult } from '../features/focus-practice/history';
import { discoverFocus, localFocusFlags, focusEntries } from '../features/focus-practice/catalog';
import { livingEntries } from '../features/living-substrate/catalog';
const focusNavigationNotice = elderCombinedPreview ? 'Stop the active journey before leaving this page.' : 'Stop Focus Practice before leaving this page.';
export function App({ runtime: providedRuntime }: {
    runtime?: PracticeRuntime;
} = {}) {
    const [runtime] = useState(() => providedRuntime || createBrowserRuntime());
    const practiceState = useSyncExternalStore(runtime.subscribe, runtime.getState);
    const [page, setPage] = useState<Page>(()=>pages.find(name=>`#${name.toLowerCase()}`===location.hash)||'Home');
    const [routinesOpen, setRoutinesOpen] = useState(false);
    const [builderOpen,setBuilderOpen]=useState(false);
    const [designerOpen,setDesignerOpen]=useState(false),[selectedTemplate,setSelectedTemplate]=useState<RoutineTemplateId>();
    const [library,setLibrary]=useState(readLibrary),[category,setCategory]=useState<Category>('all');
    const [selectedPreset,setSelectedPreset]=useState<PatternId|'hormesis-foundation'|'hormesis-advanced'>('box');
    const [selectedJourney,setSelectedJourney]=useState<JourneyId>();
    const [meditationSurface,setMeditationSurface]=useState<MeditationSurface>();
    const [timerFromLegacy,setTimerFromLegacy]=useState(false);
    const [authoredOpen,setAuthoredOpen]=useState<{ id: string; result?: FocusResult }>();
    const [meditationVersion,setMeditationVersion]=useState(0);
    const [reflectTab,setReflectTab]=useState<'journal'|'history'>(()=>location.hash==='#history'?'history':'journal');
    const [reflection,setReflection]=useState<ReflectionRequest>();
    const navigationVersion=useRef(0);
    const androidBack=useRef<()=>void>(()=>{});
    const settingsReturn=useRef<Page>('Home');
    const reflectionToken=useRef(0);
    const [prefs, setPrefs] = useState(defaultPreferences);
    const latestPrefs = useRef(prefs);
    const saves = useRef(Promise.resolve());
    const [ready, setReady] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [legacy] = useState(detectLegacyData);
    const { needRefresh: [needRefresh], offlineReady: [offlineReady], updateServiceWorker } = useRegisterSW({
        onRegisterError: () => setError('Offline setup could not finish. Please reload when connected.')
    });
    useEffect(() => {
        let live = true;
        loadPreferences().then(preferences => {
            if (live) {
                latestPrefs.current = preferences;
                setPrefs(preferences);
                runtime.preferencesChanged(preferences);
                setReady(true);
            }
        }).catch(() => {
            if (live) {
                runtime.preferencesChanged(defaultPreferences());
                setReady(true);
                setError('Local storage is unavailable. Your preferences cannot be saved.');
            }
        });
        return () => { live = false; };
    }, [runtime]);
    useEffect(() => {
        const visible = () => {
            const visible = document.visibilityState === 'visible';
            if(isAndroidApp&&!visible) runtime.interruptForAndroid();
            runtime.visibilityChanged(visible);
        };
        document.addEventListener('visibilitychange', visible);
        visible();
        return () => { document.removeEventListener('visibilitychange', visible); runtime.audio.leaveAuthored?.(); runtime.audio.stopIntegratedPreview?.(true); runtime.cancelStart(); runtime.engine.stop(); runtime.background?.dispose(); runtime.noise?.dispose(); runtime.binaural?.dispose(); };
    }, [runtime]);
    useEffect(()=>{const change=()=>{
        const authored=runtime.getState().audio.authored;
        if(integratedPreviewAvailable && authored?.scope && authoredActive(authored)){
            history.replaceState(null,'','#meditate');
            setError(focusNavigationNotice);
            return;
        }
        navigationVersion.current++;runtime.audio.leaveAuthored?.();runtime.stopNoisePreview();setRoutinesOpen(false);setBuilderOpen(false);setDesignerOpen(false);setReflection(undefined);if(location.hash==='#history')setReflectTab('history');if(location.hash==='#journal')setReflectTab('journal');setPage(pages.find(name=>`#${name.toLowerCase()}`===location.hash)||'Home');
    };window.addEventListener('hashchange',change);return()=>window.removeEventListener('hashchange',change);},[runtime]);
    useEffect(() => {
        const media = matchMedia('(prefers-color-scheme: dark)');
        const apply = () => {
            document.documentElement.dataset.theme = prefs.theme === 'system' ? (media.matches ? 'dark' : 'light') : prefs.theme;
        };
        apply();
        media.addEventListener('change', apply);
        return () => media.removeEventListener('change', apply);
    }, [prefs.theme]);
    function saveSettings(next: Preferences) {
        latestPrefs.current = next;
        setPrefs(next);
        runtime.preferencesChanged(next);
        setSaving(true);
        saves.current = saves.current.then(() => savePreferences(next)).then(() => setError('')).catch(() => setError('Your preference could not be saved. Please try again.')).finally(() => setSaving(false));
    }
    function changeTheme(theme: Theme) { saveSettings({ ...latestPrefs.current, theme }); }
    function navigate(destination: Page) {
        const authored = runtime.getState().audio.authored;
        if (integratedPreviewAvailable && authored?.scope && authoredActive(authored)) {
            if (destination !== 'Meditate') setError(focusNavigationNotice);
            return;
        }
        if (integratedPreviewAvailable) setError(current => current === focusNavigationNotice ? '' : current);
        navigationVersion.current++;
        runtime.audio.leaveAuthored?.();
        runtime.stopNoisePreview();
        setRoutinesOpen(false);setBuilderOpen(false);setDesignerOpen(false);
        setReflection(undefined);
        if(destination==='History')setReflectTab('history');
        if(destination==='Journal')setReflectTab('journal');
        setPage(destination);
        history.replaceState(null,'',`#${destination.toLowerCase()}`);
        document.getElementById('content')?.focus();
        window.scrollTo({ top: 0, behavior: 'instant' });
    }
    async function update() {
        const state = runtime.getState();
        if (state.starting || authoredActive(state.audio.authored) || state.audio.authored?.savePending ||
            previewActive(state.audio.integratedPreview) || !canActivateUpdate(runtime.engine.getState().status))
            return;
        try {
            await updateServiceWorker(true);
        }
        catch {
            setError('The update could not finish. Please try again when connected.');
        }
    }
    async function startRoutine(id: string) {
        void runtime.audio.unlock(false);
        const routine = await routineRepository.read(id);
        navigate('Practice');
        try { await runtime.start({ kind: 'routine', routine,guidanceProfile:'soft-felt-marshall.1' }); }
        catch (error) { setError(error instanceof Error ? error.message : 'Routine could not start.'); throw error; }
    }
    function openMeditation() { setTimerFromLegacy(false); navigate('Meditation'); }
    function startMeditation(config:PracticeConfig) { navigate('Meditation'); try { const starting=runtime.start(config); void starting?.catch(error=>setError(error instanceof Error?error.message:'Meditation could not start.')); } catch(error) {setError(error instanceof Error?error.message:'Meditation could not start.');} }
    function updateLibrary(next:LibraryState){try{saveLibrary(next);setLibrary(next);}catch{setError('Your saved practices could not be updated on this device. Please try again.');}}
    function favorite(id:string){updateLibrary({...library,favorites:library.favorites.includes(id)?library.favorites.filter(v=>v!==id):[...library.favorites,id]});}
    function chooseCategory(next:Category){setCategory(next);navigate('Practices');}
    function openMeditationChoices() {
        navigate('Meditate');
        chooseMeditationSurface(undefined);
    }
    function chooseMeditationSurface(next?: MeditationSurface, reopen?: { id:string; result?: FocusResult }) {
        const current=runtime.getState().audio.authored;
        if (authoredActive(current) || current?.savePending) return;
        if (runtime.getState().session.result) runtime.engine.reset();
        runtime.stopNoisePreview();
        runtime.audio.stopNarrationPreview?.();
        setSelectedJourney(undefined);
        setMeditationSurface(next);
        setAuthoredOpen(reopen);
        setMeditationVersion(value=>value+1);
        document.getElementById('content')?.focus();
        window.scrollTo({ top: 0, behavior: 'instant' });
    }
    function openAuthored(collection:Collection, id:string, result?:FocusResult) {
        navigate('Meditate');
        chooseMeditationSurface(collection,{id,result});
    }
    function openCard(card:PracticeCard){
        if(runtime.getState().starting||runtime.getState().session.status==='running'){navigate(activePage);return;}
        runtime.engine.reset();updateLibrary({...library,last:card.id});
        if(card.preset){setSelectedPreset(card.preset);navigate('Practice');}
        else if(card.template){openDesigner(card.template);}
        else if(card.journey){navigate('Meditate');if(integratedApplicationAvailable)chooseMeditationSurface('legacy');setSelectedJourney(card.journey);}
        else if(card.scene){saveSettings({...latestPrefs.current,meditation:{...latestPrefs.current.meditation,acousticScene:card.scene}});openMeditation();}
    }
    function openDesigner(template?:RoutineTemplateId){setSelectedTemplate(template);navigate('Practices');setCategory('routine');setDesignerOpen(true);}
    async function startDesigned(config:PracticeConfig){const version=navigationVersion.current;await runtime.start(config);if(navigationVersion.current===version)navigate('Practice');}
    function writeReflection(sessionId?:string,sessionName?:string){navigate('Reflect');setReflectTab('journal');setReflection({token:++reflectionToken.current,sessionId,sessionName});}
    const activePage:Page=practiceState.session.snapshot?.config.kind==='meditation-journey'?'Meditate':practiceState.session.snapshot?.config.kind==='meditation'?'Meditation':'Practice';
    const active=practiceState.starting||practiceState.session.status==='running';
    const showMini=active&&page!==activePage&&!(page==='Practice'&&activePage==='Meditate');
    androidBack.current=()=>{
        const dialog=document.querySelector<HTMLDialogElement>('dialog[open]');
        if(dialog){dialog.close();return;}
        if(authoredActive(runtime.getState().audio.authored))return;
        if(active){if(page!==activePage)navigate(activePage);return;}
        if(page==='Settings'){navigate(settingsReturn.current);return;}
        if(routinesOpen||builderOpen){navigate('Saved');return;}
        if(designerOpen){navigate('Practices');return;}
        if(authoredOpen){runtime.audio.leaveAuthored?.();setAuthoredOpen(undefined);return;}
        if(page==='Meditation'&&timerFromLegacy){runtime.engine.reset();navigate('Meditate');return;}
        if(page==='Meditate'&&meditationSurface){chooseMeditationSurface(undefined);return;}
        if(page==='Home'){void androidDevice.minimize().catch(()=>{});return;}
        navigate('Home');
    };
    useEffect(()=>{
        if(!isAndroidApp)return;
        const back=androidDevice.addListener('back',()=>androidBack.current());
        const interruption=androidDevice.addListener('interruption',()=>runtime.interruptForAndroid());
        return ()=>{void back.then(listener=>listener.remove()).catch(()=>{});void interruption.then(listener=>listener.remove()).catch(()=>{});};
    },[runtime]);
    const nativeAudioActive=active&&!practiceState.session.meditationPaused ||
        ['preparing','ready','playing','resuming'].includes(practiceState.audio.authored?.status??'');
    useEffect(()=>{
        if(isAndroidApp)void androidDevice.setPlaybackActive({active:nativeAudioActive}).catch(()=>runtime.interruptForAndroid());
    },[nativeAudioActive,runtime]);
    const reflectPage=['Reflect','Journal','History'].includes(page);
    const focusActive = integratedPreviewAvailable && practiceState.audio.authored?.scope &&
        authoredActive(practiceState.audio.authored);
    const productCollection = meditationSurface === 'legacy' ? undefined : meditationSurface;
    const authoredVisible = !integratedApplicationAvailable || productCollection !== undefined;
    const ordinaryMeditationVisible = !integratedApplicationAvailable || meditationSurface==='legacy' || activePage==='Meditate' && active;
    const authoredFavorites = integratedApplicationAvailable ? [...focusEntries,...livingEntries]
        .filter(entry=>library.favorites.includes('authored:'+entry.id)) : [];
    return <div className="shell app-shell">
    <a className="skip" href="#content">Skip to content</a>
    <header className="topbar"><button className="brand wordmark" onClick={() => navigate('Home')} aria-label="Breathward home"><Icon name="leaf" size={25}/>breathward</button><div className="topbar-actions"><SessionSoundControls preferences={prefs} onChange={saveSettings} runtime={runtime} state={practiceState}/><button className="icon-button" aria-label="Settings" onClick={()=>{settingsReturn.current=page==='Settings'?'Home':page;navigate('Settings');}}><Icon name="settings" size={19}/></button></div></header>
    <main id="content" tabIndex={-1} className={showMini?'with-mini':undefined}>
      {error && (!integratedPreviewAvailable || error !== focusNavigationNotice || focusActive) && <p role="alert" className="notice">{error}</p>}
      {practiceState.saveError && <div role="alert" className="notice">{practiceState.saveError} <button onClick={() => runtime.retrySaving()}>Retry saving</button></div>}
      {needRefresh && <div className="notice" role="status">{practiceState.starting || practiceState.session.status === 'running' ? 'An update is ready. Finish or stop your practice to update.' : authoredActive(practiceState.audio.authored) || practiceState.audio.authored?.savePending ? (integratedPreviewAvailable && practiceState.audio.authored?.scope ? (elderCombinedPreview ? 'An update is ready. Finish or stop your journey to update.' : 'An update is ready. Finish or stop Focus Practice to update.') : 'An update is ready. Finish or stop the authored evaluation to update.') : previewActive(practiceState.audio.integratedPreview) ? 'An update is ready. Stop the preview to update.' : <>A new version is ready. <button onClick={() => void update()}>Update app</button></>}</div>}
      {designerOpen?<RoutineDesigner key={selectedTemplate??'custom'} template={selectedTemplate} runtime={runtime} preferences={prefs} onPreferencesChange={saveSettings} onBack={()=>{navigate('Practices');setCategory('routine');}} onSaved={()=>navigate('Saved')} onStart={startDesigned}/>:builderOpen?<SimpleRoutineBuilder preferences={prefs} onSaved={()=>navigate('Saved')} onBack={()=>navigate('Saved')}/>:routinesOpen ? <Routines preferences={prefs} runtime={runtime} onStart={startRoutine} onBack={() => navigate('Saved')} /> : <>
      {page === 'Home' && <Home last={library.last} onOpen={openCard} onCategory={chooseCategory} onWrite={()=>writeReflection()}
        onMeditate={integratedApplicationAvailable?openMeditationChoices:undefined} onReset={()=>navigate(active?activePage:'Reset')} preferences={prefs} onBegin={startDesigned} beginDisabled={!ready||active}/>}
      {page==='Practices'&&<PracticeLibrary category={category} onCategory={setCategory} favorites={library.favorites} onFavorite={favorite} onOpen={openCard} onBuild={()=>openDesigner()}
        onMeditate={integratedApplicationAvailable?openMeditationChoices:undefined}/>}
      {page==='Reset'&&<QuickReset preferences={prefs} disabled={!ready||active} onBack={()=>navigate('Home')}
        onStart={startDesigned}/>}
      {page==='Saved'&&<><PracticeLibrary saved category="all" onCategory={setCategory} favorites={library.favorites} onFavorite={favorite} onOpen={openCard} onBuild={()=>openDesigner()}/><QuickRoutines onOpen={()=>setRoutinesOpen(true)} onStart={startRoutine}/>
        {!!authoredFavorites.length && <section aria-label="Favorite authored journeys"><h2>Saved journeys</h2><ul className="history-list">
            {authoredFavorites.map(entry=><li className="panel" key={entry.id}><h3>{entry.title}</h3>
                <button onClick={()=>openAuthored(entry.id.startsWith('living-substrate.')?'living-substrate':'focus-practice',entry.id)}>Choose {entry.title}</button>
                <button className="text-button" onClick={()=>favorite('authored:'+entry.id)}>Unsave {entry.title}</button>
            </li>)}</ul></section>}</>}
      {['Practice','Meditate','Meditation'].includes(page)&&!active&&!practiceState.session.result&&
        !(integratedApplicationAvailable&&page==='Meditate'&&meditationSurface)&&
        <button className="back" onClick={()=>navigate(page==='Meditation'&&timerFromLegacy?'Meditate':'Practices')}>
            <Icon name="back" size={16}/>{page==='Meditation'&&timerFromLegacy?'Legacy journeys':'All practices'}
        </button>}
      {integratedApplicationAvailable && page==='Meditate' && !active && !focusActive &&
        <MeditationChoices focus={discoverFocus(localFocusFlags)} living={livingEntries} onJourney={openAuthored}
            onLegacy={id=>{chooseMeditationSurface('legacy');setSelectedJourney(id);}}
            section={meditationSurface} onChoose={chooseMeditationSurface} onBack={()=>chooseMeditationSurface(undefined)}
            disabled={practiceState.audio.authored?.savePending}/>}
      {integratedApplicationAvailable && page==='Meditate' && meditationSurface==='legacy' && !active &&
        !(activePage==='Meditate'&&practiceState.session.result) &&
        <section className="legacy-meditation-heading"><h1>Legacy</h1>
            <button onClick={()=>{setTimerFromLegacy(true);navigate('Meditation');}}>Meditation timer</button>
        </section>}
      {integratedPreviewAvailable && authoredVisible && (focusVisible || elderCombinedPreview) && page === 'Meditate' && ready && !active && practiceState.audio.authored &&
        <FocusPractice key={integratedApplicationAvailable?meditationVersion:undefined} runtime={runtime} state={practiceState.audio.authored} blocked={previewActive(practiceState.audio.integratedPreview)}
            {...(integratedApplicationAvailable && productCollection ? { productCollection, reopen: authoredOpen,
                onReflect: writeReflection, favorites: library.favorites, onFavorite: favorite } : {})}
            {...(elderCombinedPreview ? { master: { value: prefs.volumes.master,
                change: (value: number) => saveSettings({ ...latestPrefs.current, volumes: { ...latestPrefs.current.volumes, master: value } }) } } : {})} />}
      {!focusActive && (page==='Meditate'&&ordinaryMeditationVisible||page==='Practice'&&practiceState.session.snapshot?.config.kind==='meditation-journey')&&(ready?<Meditate key={selectedJourney??'journeys'} initialJourney={selectedJourney} runtime={runtime} state={practiceState} onTimer={openMeditation} preferences={prefs} onPreferencesChange={saveSettings} onReflect={writeReflection} inMeditationLibrary={integratedApplicationAvailable&&page==='Meditate'}/>:<p role="status">Loading your saved settings…</p>)}
      {!integratedApplicationBuild && integratedPreviewAvailable && page === 'Meditate' && ready && !active && !focusActive &&
          practiceState.audio.integratedPreview && <IntegratedPreview runtime={runtime} state={practiceState.audio.integratedPreview}
            blocked={authoredActive(practiceState.audio.authored)} />}
      {!integratedApplicationBuild && integratedPreviewAvailable && page === 'Meditate' && ready && !active && !focusActive &&
          practiceState.audio.authored && <AuthoredEvaluation runtime={runtime} state={practiceState.audio.authored}
            blocked={previewActive(practiceState.audio.integratedPreview)} />}
      {page === 'Practice' && practiceState.session.snapshot?.config.kind!=='meditation-journey' && (ready?<Practice key={selectedPreset} initialPreset={selectedPreset} runtime={runtime} state={practiceState} onDone={() => navigate('Home')} onRoutines={() => {navigate('Saved');setRoutinesOpen(true);}} onMeditation={openMeditation} preferences={prefs} onPreferencesChange={saveSettings} onReflect={writeReflection}/>:<p role="status">Loading your saved settings…</p>)}
      {page === 'Meditation' && !ready && <p role="status">Loading your saved settings…</p>}
      {page === 'Meditation' && ready && (practiceState.starting || practiceState.session.snapshot?.config.kind==='meditation' && (practiceState.session.status==='running' || practiceState.session.result) ? <Practice runtime={runtime} state={practiceState} onDone={()=>{runtime.engine.reset();navigate('Meditation');}} preferences={prefs} onPreferencesChange={saveSettings} onReflect={writeReflection}/> : <Meditation preferences={prefs} onChange={saveSettings} runtime={runtime} onStart={startMeditation} onChooseTrack={()=>navigate('Settings')}/>)}
      {reflectPage&&<><p className="eyebrow">SPACE FOR REFLECTION</p><h1>Your words.<br/>Your own meaning.</h1><p className="intro">Write after a practice, or whenever something asks for your attention.</p><div className="tabs" role="tablist" aria-label="Reflection view"><button className="tab" role="tab" aria-selected={reflectTab==='journal'} onClick={()=>setReflectTab('journal')}>Journal</button><button className="tab" role="tab" aria-selected={reflectTab==='history'} onClick={()=>setReflectTab('history')}>Practice history</button></div>{reflectTab==='journal'?<Journal request={reflection}/>:<History embedded version={practiceState.historyVersion} onReflect={writeReflection}/>}</>}
      {integratedPreviewAvailable && reflectPage && reflectTab === 'history' && <FocusHistory onReflect={writeReflection}
        onRestore={integratedApplicationAvailable ? result=>openAuthored(result.scope,result.launch.templateId,result) : undefined}/>}
      {page === 'Settings' && <><button className="back" onClick={()=>navigate(active?activePage:settingsReturn.current)}><Icon name="back" size={16}/>{active?(activePage==='Meditate'?'Return to journey':'Return to practice'):'Back'}</button><Settings runtime={runtime} theme={prefs.theme} volumes={prefs.volumes} ready={ready} saving={saving} storageFailed={!!error} legacy={legacy} onThemeChange={changeTheme} onVolumeChange={(bus, value) => saveSettings({ ...latestPrefs.current, volumes: { ...latestPrefs.current.volumes, [bus]: value } })} preferences={prefs} onPreferencesChange={saveSettings} background={runtime.background} running={practiceState.session.status === 'running'} onJourneyMixChange={mix=>runtime.setJourneyMix(mix)} liveJourneyMix={practiceState.audio.journey?.liveMix}/></>}
      {integratedApplicationAvailable && page === 'Settings' && <OfflineResources/>}
      </>}
      {offlineReady&&<p className="offline-note">{integratedApplicationAvailable?'Daily practices ready offline':'Ready offline'}</p>}
    </main>
    {showMini&&<button className="mini" aria-label="Return to active practice" onClick={()=>navigate(activePage)}><span className="mini-dot" aria-hidden="true"/><span><strong>{practiceState.session.snapshot?.name??'Getting ready'}</strong><small>{practiceState.starting?'Preparing sound…':formatDuration(practiceState.session.remainingMs/1000)+' in this stage'}</small></span><span className="arrow" aria-hidden="true">›</span></button>}
    <Navigation page={routinesOpen||builderOpen?'Saved':page} onNavigate={navigate}/>
  </div>;
}
