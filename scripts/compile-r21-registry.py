"""Build the local-only R2.1 catalog from the three verified research packages."""
import argparse
import base64
import copy
import gzip
import hashlib
import importlib.util
import itertools
import json
import sys
import zipfile
from pathlib import Path

import numpy as np
from jsonschema import validators
from jsonschema.exceptions import ValidationError


PACKAGES = {
    'r21': ('BBW_DSP_Acoustic_Identity_and_Journey_R2_1', '-1',
            '112d9222d16c61ba5e97ca6143e097981780fc68763759dd4e6fa26a401f1575'),
    'r30': ('BBW_Phase_R3_Focus_Practice_and_Journey_Library', '',
            '14eccf6a1ca5e33bf3c51bb733fd4b7c11fbda1b2f9d8f9870ca56d8d99e4de4'),
    'r31': ('BBW_Phase_R3_1_Living_Substrate_Journey_Library', '',
            '22e804b2c71cb294d7db95443769e2e699aa1a33820b6f34b417bb7a643860c7'),
}
FOCUS21 = {
    44100: '4426b0503ac36d51b95b41157c10f9e5c324773910c330f06fd78a5bd4bb26d9',
    48000: '15a3c7bdcb1777c060cede13c5d6e084ae639fa688a210474d6612c39d7a6fba',
}
STATIC_NUMERIC = ('tilt', 'hp', 'uncoupled_lp', 'room', 'body')
STATIC_KEYS = (*STATIC_NUMERIC, 'schema', 'kind', 'fs', 'seed_u32', 'oscillators')
PHASE_KEYS = ('id', 'role', 'anchor_id', 'edge_id', 'start_frame', 'end_frame')
RESERVATION_KEYS = ('id', 'bus', 'start_frame', 'end_frame')


def read(path):
    return json.loads(path.read_text(encoding='utf-8'))


def encode(value):
    return json.dumps(value, ensure_ascii=True, allow_nan=False, sort_keys=True,
                      separators=(',', ':')).encode('utf-8')


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def save(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(encode(value) + b'\n')


def verify_package(key, scratch):
    name, suffix, pin = PACKAGES[key]
    archive = scratch / f'{name}{suffix}.zip'
    assert digest(archive) == pin, f'{key} archive digest mismatch'
    root = scratch / key / name
    with zipfile.ZipFile(archive) as locked:
        assert (root / 'MANIFEST.json').read_bytes() == locked.read(f'{name}/MANIFEST.json')
    manifest = read(root / 'MANIFEST.json')['files']
    actual = {p.relative_to(root).as_posix() for p in root.rglob('*') if p.is_file()
              and not (key == 'r21' and '__pycache__' in p.parts and p.suffix == '.pyc')}
    assert actual == set(manifest) | {'MANIFEST.json'}, f'{key} extraction contains a file outside its manifest'
    for path, entry in manifest.items():
        file = (root / path).resolve()
        assert file.is_relative_to(root.resolve())
        assert file.stat().st_size == entry.get('size_bytes', entry.get('bytes')), path
        assert digest(file) == entry['sha256'], path
    return root


def checked_launch(launch, pin, rate, frames):
    assert launch['schema'] == 'bbw.dsp.verified-launch/1.1.0'
    assert launch['program_sha256'] == pin and launch['fs'] == rate and launch['frames'] == frames
    assert hashlib.sha256(launch['program_json'].encode('utf-8')).hexdigest() == pin
    payload = json.loads(launch['program_json'])
    assert payload['schema'] == 'bbw.dsp.compiled-program/1.0.0'
    assert payload['fs'] == rate and payload['frames'] == frames
    return payload


def load_module(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def schema(root, path):
    definition = read(root / path)
    return validators.validator_for(definition)(definition)


def subset(item, keys):
    return {key: item[key] for key in keys}


def validate_transport(transport, journey, rate, launch, validator):
    validator.validate(transport)
    assert transport['sample_rate_hz'] == rate
    assert transport['total_frames'] == (journey['total_ms'] * rate + 500) // 1000 == launch['frames']
    assert transport['protected_tuning_frames'] == [465 * rate, 555 * rate]
    assert next(p for p in transport['acoustic'] if p['role'] == 'reorientation')['start_frame'] == launch['frames'] - rate * 180
    for lane in ('acoustic', 'stages', 'optional_events'):
        for part in transport[lane]:
            assert part['start_frame'] == (part['start_ms'] * rate + 500) // 1000
            assert part['end_frame'] == (part['end_ms'] * rate + 500) // 1000
    for lane in ('acoustic', 'stages'):
        parts = transport[lane]
        assert parts[0]['start_frame'] == 0 and parts[-1]['end_frame'] == launch['frames']
        assert all(a['end_frame'] == b['start_frame'] for a, b in zip(parts, parts[1:]))


def bind_transport(transport, launch):
    # Bind clocks and reservation IDs without moving any script or stage prose into application assets.
    score = {
        'schema': transport['schema'], 'id': transport['id'], 'template_version': transport['template_version'],
        'rate': transport['sample_rate_hz'], 'frames': transport['total_frames'],
        'protected': transport['protected_tuning_frames'], 'acoustic': [subset(p, PHASE_KEYS) for p in transport['acoustic']],
        'stages': [{**subset(p, PHASE_KEYS), 'phase_id': p['phase_id'],
                    'quiet': p['protected_voice_and_one_shots']} for p in transport['stages']],
        'reservations': [subset(p, RESERVATION_KEYS) for p in transport['optional_events']],
        'variant': {k: transport[k] for k in ('breath_mode', 'guidance', 'intent', 'register') if k in transport},
        'program_sha256': launch['program_sha256'],
    }
    return score


def verify_static(local, fixed, compiler, rate):
    def numeric(program, key):
        data = program[key]
        return np.asarray(data['sos_by_cutoff'] if key in ('room', 'body') else data)

    differences = {key: float(np.max(np.abs(numeric(local, key) - numeric(fixed, key)))) for key in STATIC_NUMERIC}
    assert max(differences.values()) < 5e-14
    result = compiler.canonical_program(local, rate)
    assert subset(result, STATIC_KEYS) == subset(fixed, STATIC_KEYS)
    assert result['curves'] == local['curves'] and result['frames'] == local['frames']
    deliberately_wrong = copy.deepcopy(local)
    deliberately_wrong['tilt'][0][0] += 1e-13
    try:
        compiler.canonical_program(deliberately_wrong, rate)
    except AssertionError:
        return differences
    raise AssertionError('An out-of-tolerance coefficient was accepted')


def compile_bed(plan, rate, compiler, route_schema):
    route_schema.validate(plan)
    assert all(bool(p['edge_id']) == (p['role'] in ('transition', 'return')) for p in plan['phases'])
    fields, intro = compiler.routes.fields_for(plan)
    program = compiler.canonical_program(compiler.compile_program(fields, plan['total_seconds'], rate), rate)
    program['curves']['output.trim']['curves_frames'][-1][1] = program['frames'] - 1
    return compiler.seal(program), compiler.routes.transport(plan, intro, rate)


def identity_registry(r21, compiler):
    catalog = load_module(r21 / 'validation/identity_catalog.py', 'r21_identity_validation')
    identity = schema(r21, 'schemas/acoustic-identity-contract.schema.json')
    grammar = read(r21 / 'transitions/route-grammar.json')
    edges = read(r21 / 'transitions/edges.json')
    for source in (grammar, edges):
        schema(r21, 'schemas/companion-contracts.schema.json').validate(source)
    assert edges['edges'] == compiler.routes.lookup()
    states = compiler.routes.states()
    result = {}
    for level in catalog.LEVELS:
        path = f'identity/focus-{level}.json'
        contract = read(r21 / path)
        identity.validate(contract)
        design = contract['generated_design']
        anchor = design['stable_anchor']
        assert contract['focus_level'] == level and design['values'] == states[anchor]
        assert not catalog.variant_issues(level, design['values'])
        mutated = {**design['values'], 'masker.local_center_hz': design['values']['masker.local_center_hz'] + 1}
        assert 'masker.local_center_hz' in catalog.variant_issues(level, mutated)
        parent = read(r21 / design['blend_source'])['states'][int(design['json_pointer'].split('/')[-1])]
        assert parent['anchor_id'] == anchor and parent['values'] == design['values']
        result[anchor] = {
            'source': path, 'source_sha256': digest(r21 / path), 'schema': contract['schema'], 'level': level,
            'classification': design['kind'], 'profile': design['blend_source'], 'pointer': design['json_pointer'],
            'family': design['coarse_family'], 'values': design['values'], 'active': design['active_signature'],
        }
    numeric_automation = ('parameter_path', 'start_fraction', 'end_fraction', 'from_value', 'to_value',
                          'trajectory', 'phase_policy', 'filter_state_policy')
    for row in edges['edges'].values():
        start, end = (states[row[key]['anchor_id']] for key in ('from', 'to'))
        assert {x['parameter_path'] for x in row['automation']} == set(start) == set(end)
        for lane in row['automation']:
            key = lane['parameter_path']
            assert (lane['from_value'], lane['to_value']) == (start[key], end[key])
            assert 0 <= lane['start_fraction'] < lane['end_fraction'] <= 1
    graph = {
        'schema': grammar['schema'], 'clock': grammar['clock'], 'return_law': grammar['return_law'],
        'nodes': {n['id']: subset(n, ('min_sustained_seconds', 'minimum_stabilization_seconds'))
                  for n in grammar['nodes'] if n['role'] == 'stable'},
        'edges': {name: {'from': row['from']['anchor_id'], 'to': row['to']['anchor_id'],
                         'duration': row['duration'], 'automation': [subset(lane, numeric_automation) for lane in row['automation']]}
                  for name, row in edges['edges'].items()},
    }
    return {'schema': 'bbw.acoustic-identities/r21.1', 'preparation': 'warm-first', 'identities': result}, graph


def route_tests(r21, compiler, route_schema):
    routes = compiler.routes
    old = read(r21 / 'validation/route_solver_examples.json')
    assert routes.solve(21, 3240, True) == old['default_min']
    assert routes.solve(21, 3000, False) == old['alternate']
    assert routes.automatic_path(21, 1400) == old['too_short']
    assert [routes.solve(n, 3240, False) for n in (10, 12, 15, 21, 23, 25, 27)] == old['all_destinations']
    plans = [routes.automatic_path(n, 3900, adjacent) for adjacent in (False, True)
             for n in (10, 12, 15, 21, 23, 25, 27)]
    for plan in plans:
        for rate in compiler.RATE_SET:
            _, transport = compile_bed(plan, rate, compiler, route_schema)
            assert transport['total_frames'] == plan['total_seconds'] * rate
    invalid = copy.deepcopy(plans[-1])
    next(p for p in invalid['phases'] if p['role'] == 'transition')['edge_id'] = '10-to-27'
    wrong_way = copy.deepcopy(plans[-1])
    next(p for p in wrong_way['phases'] if p['role'] == 'transition')['edge_id'] = '12-to-10'
    short_edge = copy.deepcopy(plans[-1])
    transition = next(i for i,p in enumerate(short_edge['phases']) if p['role'] == 'transition')
    short_edge['phases'][transition]['end_s'] = short_edge['phases'][transition]['start_s'] + 1
    short_edge['phases'][transition + 1]['start_s'] = short_edge['phases'][transition]['end_s']
    for plan in (invalid, wrong_way, short_edge, old['too_short']):
        try:
            compile_bed(plan, 48000, compiler, route_schema)
        except (AssertionError, KeyError, ValueError, ValidationError):
            continue
        raise AssertionError('An invalid directed route was accepted')
    return {'solver': old, 'automatic_routes': plans, 'extra_rejections': 4}


def registry(main, old, roots, out, fixed):
    r21, r30, r31 = roots
    expected_old = read(r31 / 'upstream/R3_0_PROGRAM_PINS.json')
    original = read(r30 / 'tests/VALIDATION_RESULTS.json')['configurations']
    assert len(original) == 288
    assert all(x['canonical_program_sha256'] == expected_old[f'{x["id"]}/{x["rate"]}'] for x in original)
    expected_new = read(r31 / 'replay/PROGRAM_SHA256.json')
    assert len(expected_old) == len(expected_new) == 12
    canonical = main.canonical_program
    native_compile = old.compile_program
    old.compile_program = lambda fields, seconds, rate: canonical(native_compile(fields, seconds, rate), rate)
    packages = (
        ('focus-practice', r30, old, 'JOURNEY_LIBRARY_CATALOG.json', expected_old),
        ('living-substrate', r31, main, 'LIVING_SUBSTRATE_CATALOG.json', expected_new),
    )
    route_schema = schema(r21, 'schemas/journey-route.schema.json')
    assets = {rate: {} for rate in main.RATE_SET}
    rows, terminal, variants = [], [], {}
    with (out / 'transport-fixtures.ndjson.gz').open('wb') as file, gzip.GzipFile(fileobj=file, mode='wb', mtime=0, filename='') as stream:
        for collection, root, compiler, catalog, pins in packages:
            transport_schema = schema(root, 'tests/transport.schema.json')
            template_schema = schema(root, 'tests/journey.schema.json')
            for entry in read(root / catalog)['journeys']:
                journey = compiler.get_template(entry['id'])
                template_schema.validate(journey)
                assert journey['id'] == entry['id'] and journey['focus_route'] == entry['focus_route']
                assert journey['total_ms'] == entry['duration_s'] * 1000
                route_schema.validate(compiler.plan_for(journey, 'natural', 'neutral'))
                item = {'id': journey['id'], 'collection': collection, 'title': entry['title'], 'templateVersion': journey['version'],
                        'durationMs': journey['total_ms'], 'route': journey['focus_route'], 'rates': {}}
                for rate in main.RATE_SET:
                    pin = pins[f'{journey["id"]}/{rate}']
                    baseline, transport = compiler.assemble(journey, rate, 'natural', 'off')
                    validate_transport(transport, journey, rate, baseline, transport_schema)
                    payload = checked_launch(baseline, pin, rate, entry['duration_s'] * rate)
                    assert subset(payload, STATIC_KEYS) == subset(fixed[rate], STATIC_KEYS)
                    assert payload['curves']['output.trim']['curves_frames'][-1][1] == baseline['frames'] - 1
                    if compiler is main:
                        shipped = read(root / 'replay' / f'{journey["id"]}-{rate}.launch.json')
                        assert shipped == baseline
                        baseline = shipped
                    prior = assets[rate].setdefault(pin, baseline)
                    assert baseline == prior
                    score = bind_transport(transport, baseline)
                    item['rates'][str(rate)] = {
                        'rate': rate, 'frames': baseline['frames'], 'programSha256': pin, 'seed': payload['seed_u32'],
                        'programSchema': payload['schema'], 'transportSchema': transport['schema'],
                        'transportSha256': hashlib.sha256(encode(score)).hexdigest(),
                    }
                    save(out / 'transports' / f'{journey["id"]}-{rate}.json', score)
                    vary = itertools.product(compiler.BREATH, compiler.GUIDANCE, ('neutral', 'spiritual'))
                    for breath, guidance, intent in vary:
                        options = itertools.product((False, True), (False, True), ('plain', 'poetic')) if compiler is main else [(True, True, None)]
                        for chime, note, register in options:
                            kwargs = {'register': register} if register else {}
                            launch, changed = compiler.assemble(journey, rate, breath, guidance, intent, chime, note, **kwargs)
                            assert launch == baseline
                            validate_transport(changed, journey, rate, launch, transport_schema)
                            stream.write(encode({'collection': collection, 'chime': chime, 'note': note,
                                                 **bind_transport(changed, launch)}) + b'\n')
                            variants[collection] = variants.get(collection, 0) + 1
                    terminal.append(terminal_reference(main, journey['id'], payload))
                rows.append(item)
    assert variants == {'focus-practice': 288, 'living-substrate': 2304}
    assert len(rows) == 12 and len({r['id'] for r in rows}) == 12
    program_registry = {'schema': 'bbw.acoustic-program-registry/1.0.0', 'engine': 'r21', 'programs': rows}
    save(out / 'registry/programs.json', program_registry)
    for rate in main.RATE_SET:
        save(out / f'registry/launches-{rate}.json', assets[rate])
    return variants, terminal


def advance(kernel, frame):
    while kernel.pos < frame:
        kernel.block(min(frame - kernel.pos, 65536))
    assert kernel.pos == frame


def reference(kernel, size):
    snapshot = kernel.snapshot()
    checkpoint = {**snapshot, 'schema': 'bbw.dsp.checkpoint/1.1.0',
                  'fs': kernel.fs, 'program_frames': kernel.p['frames']}
    samples = kernel.block(size).astype('<f4')
    assert np.isfinite(samples).all() and np.max(np.abs(samples)) < 0.5
    return {'checkpoint': checkpoint, 'pcm': base64.b64encode(samples.tobytes()).decode('ascii')}


def terminal_reference(compiler, id_, program):
    rate, frames = program['fs'], program['frames']
    final = compiler.Kernel(program)
    final.pos = frames - rate * 2 - 513
    advance(final, frames - 513)
    row = reference(final, 513)
    assert np.frombuffer(base64.b64decode(row['pcm']), dtype='<f4')[-2:].tolist() == [0, 0]
    protected = compiler.Kernel(program)
    protected.pos = 465 * rate - rate * 2
    advance(protected, 465 * rate)
    _, tone, *_ = protected.block(513, stems=True)
    assert not np.any(tone)
    return {'id': id_, 'rate': rate, **row}


def acoustic_probes(compiler, identities, graph):
    states = compiler.routes.states()
    edges = compiler.routes.lookup()
    for rate in compiler.RATE_SET:
        for anchor in identities['identities']:
            fields = compiler.routes.hold(states[anchor])
            program = compiler.canonical_program(compiler.compile_program(fields, 3, rate), rate)
            kernel = compiler.Kernel(program)
            advance(kernel, rate)
            yield {'id': anchor, 'rate': rate, 'program': program, **reference(kernel, 513)}
        for edge, info in graph['edges'].items():
            duration = info['duration']['recommended']
            fields = compiler.routes.hold(states[info['from']])
            compiler.routes.append_edge(fields, edges[edge], 1, duration)
            program = compiler.canonical_program(compiler.compile_program(fields, duration + 2, rate), rate)
            kernel = compiler.Kernel(program)
            advance(kernel, (1 + duration // 2) * rate - 257)
            yield {'id': edge, 'rate': rate, 'program': program, **reference(kernel, 513)}


def native_probes(compiler, r31, out):
    cases = []
    for id_, rate, role in (
        ('living-substrate.warmth-returns', 44100, 'return'),
        ('living-substrate.space-between', 48000, 'transition'),
    ):
        launch = read(r31 / 'replay' / f'{id_}-{rate}.launch.json')
        transport = read(out / 'transports' / f'{id_}-{rate}.json')
        points = read(r31 / 'tests/probes' / f'{id_}-{rate}-warm-checkpoints.json')['states']
        program = json.loads(launch['program_json'])
        for target in ('dwell', role, 'terminal_fade'):
            segment = next(p for p in transport['acoustic'] if p['role'] == target)
            end = target == 'terminal_fade'
            at = program['frames'] - 1501 if end else segment['start_frame'] + rate * 5
            nearest = max((int(x) for x in points if int(x) <= at), default=0)
            kernel = compiler.Kernel(program)
            if nearest:
                kernel.restore(points[str(nearest)])
            advance(kernel, at)
            cases.append({'id': id_, 'rate': rate, 'name': target, 'end': end, **reference(kernel, 1501 if end else 1603)})
    return cases


def main():
    if not __debug__:
        raise RuntimeError('Research checks require Python assertions.')
    if not sys.flags.utf8_mode:
        raise RuntimeError('Run this compiler with Python UTF-8 mode enabled (-X utf8).')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--scratch', type=Path, required=True, help='project tmp directory containing phase-5a and phase-5c')
    parser.add_argument('--out', type=Path, required=True, help='isolated build output directory')
    route = parser.add_mutually_exclusive_group()
    route.add_argument('--route', type=Path, help='validate an authored R2.1 route as a diagnostic')
    route.add_argument('--destination', type=int, choices=(10, 12, 15, 21, 23, 25, 27), help='solve an automatic R2.1 path as a diagnostic')
    parser.add_argument('--seconds', type=int)
    parser.add_argument('--adjacent', action='store_true')
    parser.add_argument('--rate', type=int, default=48000, choices=(44100, 48000))
    args = parser.parse_args()
    sys.dont_write_bytecode = True
    sys.pycache_prefix = str(args.out.resolve() / 'unused-pycache')
    r21, r30, r31 = (verify_package(key, (args.scratch / phase).resolve()) for key, phase in
                     (('r21', 'phase-5a'), ('r30', 'phase-5a'), ('r31', 'phase-5c')))
    compiler = load_module(r31 / 'tests/compile_journey.py', 'r31_locked_compiler')
    old = load_module(r30 / 'tests/compile_journey.py', 'r30_locked_compiler')
    out = args.out.resolve()
    out.mkdir(parents=True, exist_ok=True)
    route_schema = schema(r21, 'schemas/journey-route.schema.json')
    if args.route is not None or args.destination is not None:
        if args.destination is not None and (args.seconds is None or args.seconds < 1):
            parser.error('--destination requires a positive --seconds value')
        plan = (read(args.route) if args.route else compiler.routes.automatic_path(args.destination, args.seconds, args.adjacent))
        if plan.get('feasible') is False:
            save(out / 'infeasible.json', plan)
            return 2
        launch, transport = compile_bed(plan, args.rate, compiler, route_schema)
        save(out / 'diagnostic.json', {'authorization': 'diagnostic-only', 'route': plan, 'launch': launch, 'transport': transport})
        return 0
    fixed, static = {}, {}
    for rate, expected in FOCUS21.items():
        file = f'runtime/focus-21-{rate}.launch.json'
        assert (r21 / file).read_bytes() == (compiler.BASE / file).read_bytes()
        frozen = read(r21 / file)
        fixed[rate] = checked_launch(frozen, expected, rate, rate * 3240)
        route = compiler.routes.named_path()
        fields, _ = compiler.routes.fields_for(route)
        local = compiler.compile_program(fields, route['total_seconds'], rate)
        static[rate] = verify_static(local, fixed[rate], compiler, rate)
        assert compile_bed(route, rate, compiler, route_schema)[0] == frozen
    identities, graph = identity_registry(r21, compiler)
    save(out / 'registry/identities.json', identities)
    save(out / 'registry/graph.json', graph)
    summary = route_tests(r21, compiler, route_schema)
    print('Canonical static inputs, seven identities and all directed route constraints verified.', flush=True)
    variants, terminal = registry(compiler, old, (r21, r30, r31), out, fixed)
    print(f'24 published journey-rate identities and {sum(variants.values())} transport variants verified.', flush=True)
    save(out / 'reference.json', {'probes': list(acoustic_probes(compiler, identities, graph)), 'terminal': terminal})
    save(out / 'native-reference.json', native_probes(compiler, r31, out))
    save(out / 'validation.json', {'static_max_differences': static, 'variants': variants, **summary})
    return 0


if __name__ == '__main__':
    sys.exit(main())
