import { describe, expect, it, vi } from 'vitest';
import { PRESETS, exportRecipe, importRecipe } from '../audio/acoustic/model';
import { defaultJourney, exportJourney, importJourney } from '../audio/acoustic/journey';
import { compileJourney, validateJourneyConfig, type JourneyConfig } from '../meditation-suite/model';
import { journeyNotes } from '../meditation-suite/tones';
import { narrationPlan } from '../meditation-suite/voice-narration';
import { createSnapshot, type PracticeConfig } from '../session/config';
import fixtureText from './fixtures/phase-5a-legacy-contracts.json?raw';

interface CompiledContract {
  durationSeconds: number;
  stagesSha256: string;
}

interface LegacyFixture {
  sourceCommit: string;
  journeys: (CompiledContract & {
    config: JourneyConfig;
    configSha256: string;
    notesSha256: string;
    narrationPlanSha256: string;
  })[];
  acoustic: {
    recipes: { id: string; sha256: string }[];
    defaultJourneySha256: string;
  };
  practice: (CompiledContract & { config: PracticeConfig })[];
}

const fixture = JSON.parse(fixtureText) as LegacyFixture;
const { createHash } = await vi.importActual<{
  createHash: (algorithm: 'sha256') => {
    update: (data: string, encoding: 'utf8') => { digest: (encoding: 'hex') => string };
  };
}>('node:crypto');

function sha256(text: string) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function digest(value: unknown) {
  return sha256(JSON.stringify(value));
}

describe('immutable legacy contracts captured before Phase 5A', () => {
  // The input comes from the checked-in fixture, never a factory from the test run.
  it.each(fixture.journeys)('reads schema $config.schemaVersion with its released plan', (entry) => {
    const parsed = validateJourneyConfig(entry.config);
    expect(digest(parsed)).toBe(entry.configSha256);
    expect(parsed.sound.timeline.durationSeconds).toBe(entry.durationSeconds);
    expect(digest(compileJourney(parsed))).toBe(entry.stagesSha256);
    expect(digest(journeyNotes(parsed))).toBe(entry.notesSha256);
    expect(digest(narrationPlan(parsed))).toBe(entry.narrationPlanSha256);
  });

  it.each(fixture.acoustic.recipes)('preserves the serialized $id recipe', ({ id, sha256: expected }) => {
    const preset = PRESETS.find((recipe) => recipe.id === id);
    expect(preset, id).toBeDefined();
    const json = exportRecipe(preset!);
    expect(sha256(json)).toBe(expected);
    expect(exportRecipe(importRecipe(json))).toBe(json);
  });

  it('preserves the serialized default Lab route', () => {
    const json = exportJourney(defaultJourney());
    expect(sha256(json)).toBe(fixture.acoustic.defaultJourneySha256);
    expect(exportJourney(importJourney(json))).toBe(json);
  });

  it.each(fixture.practice)('retains the compiled stages for saved $config.kind', ({ config, durationSeconds, stagesSha256 }) => {
    const snapshot = createSnapshot(config, 'baseline-fixture', '2000-01-01T00:00:00.000Z');
    expect(snapshot.plannedDurationSeconds).toBe(durationSeconds);
    expect(digest(snapshot.stages)).toBe(stagesSha256);
  });
});
