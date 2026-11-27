"""Project verified Phase 5C fixtures into compact development timing data and pins."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path


VARIANTS_SHA = '0ed7636568a4015016b8b712c4dd8e70aa48c93eefd037e990c965686bd97a2a'
RATES = (44100, 48000)


def read(path):
    return json.loads(path.read_text(encoding='utf-8'))


def encode(value):
    return json.dumps(value, ensure_ascii=True, allow_nan=False, sort_keys=True,
                      separators=(',', ':')).encode('ascii')


def digest(value):
    return hashlib.sha256(encode(value)).hexdigest()


def frame_to_ms(frame, rate):
    value = (frame * 1000 + rate // 2) // rate
    assert (value * rate + 500) // 1000 == frame
    return value


def compact(row, rate):
    return [row['id'], row['role'], frame_to_ms(row['start_frame'], rate),
            frame_to_ms(row['end_frame'], rate), row['anchor_id'], row['edge_id']]


def compile_timing(fixtures, pins):
    decoded = gzip.decompress((fixtures / 'transport-fixtures.ndjson.gz').read_bytes())
    assert hashlib.sha256(decoded).hexdigest() == VARIANTS_SHA
    table = {row['id']: row for row in read(pins)['programs']}
    rows = [json.loads(line) for line in decoded.splitlines()]
    assert len(rows) == 2592
    data, trust, sets, pool, events, event_indices = {}, {}, [], {}, [], {}
    for id_, entry in table.items():
        for rate in RATES:
            path = fixtures / 'transports' / f'{id_}-{rate}.json'
            score = read(path)
            assert path.read_bytes() == encode(score) + b'\n'
            assert digest(score) == entry['rates'][str(rate)]['transportSha256']
            rows.append({**score, 'collection': entry['collection'], 'chime': False, 'note': False})
    for raw in rows:
        score = {k: v for k, v in raw.items() if k not in ('collection', 'chime', 'note')}
        id_, rate = score['id'], score['rate']
        entry = table[id_]
        approved = entry['rates'][str(rate)]
        assert raw['collection'] == entry['collection']
        assert score['schema'] == approved['transportSchema'] and score['template_version'] == entry['templateVersion']
        assert score['program_sha256'] == approved['programSha256'] and score['frames'] == approved['frames']
        assert score['protected'] == [465 * rate, 555 * rate]
        stages = [compact(p, rate) + [p['phase_id'], p['quiet']] for p in score['stages']]
        acoustic = [compact(p, rate) for p in score['acoustic']]
        template = data.setdefault(id_, {'stages': stages, 'acoustic': acoustic, 'variants': {}})
        assert template['stages'] == stages and template['acoustic'] == acoustic
        v = score['variant']
        key = '/'.join([v['breath_mode'], v['guidance'], v['intent'], v.get('register', '-'),
                        str(int(raw['chime'])), str(int(raw['note']))])
        reservations = [[e['id'], e['bus'], frame_to_ms(e['start_frame'], rate),
                         frame_to_ms(e['end_frame'], rate)] for e in score['reservations']]
        indices = []
        for event in reservations:
            key_tuple = tuple(event)
            if key_tuple not in event_indices:
                event_indices[key_tuple] = len(events)
                events.append(event)
            indices.append(event_indices[key_tuple])
        packed = tuple(indices)
        if packed not in pool:
            pool[packed] = len(sets)
            sets.append(indices)
        assert template['variants'].setdefault(key, pool[packed]) == pool[packed]
        trusted = trust.setdefault(id_, {}).setdefault(key, {})
        value = digest(score)
        assert trusted.setdefault(str(rate), value) == value
    assert len(data) == 12
    assert all(set(r) == {'44100','48000'} for t in trust.values() for r in t.values())
    return (dict(schema='bbw.authored-timing/1.0.0', templates=data, events=events, reservations=sets),
            dict(schema='bbw.authored-timing-pins/1.0.0', source_sha256=VARIANTS_SHA, templates=trust))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('fixtures', type=Path)
    parser.add_argument('registry', type=Path)
    parser.add_argument('out', type=Path)
    args = parser.parse_args()
    if not __debug__:
        raise RuntimeError('Integrity checks require Python assertions.')
    data, pins = compile_timing(args.fixtures, args.registry)
    args.out.mkdir(parents=True, exist_ok=True)
    for name, value in [('timing-data', data), ('timing-pins', pins)]:
        path = args.out / f'{name}.json'
        payload = encode(value) + b'\n'
        path.write_bytes(payload)
        print(f'{path.name}: {len(payload)} bytes, {hashlib.sha256(payload).hexdigest()}')
    print(f'{sum(len(x["variants"]) for x in data["templates"].values())} unique options, {len(data["reservations"])} pooled event sets')


if __name__ == '__main__':
    main()
