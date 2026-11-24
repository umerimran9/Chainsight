"""Merge overlapping flagged seeds; report one bounded case per connected group."""
from copy import deepcopy
import hashlib
import json
from pathlib import Path

from investigation_reports import (collect_evidence, semantic_lookup, report_analysis,
                                  render_report, save_json, atomic_text, make_prompt)


def merge_cases(blocks, window_hours=24, min_shared=1):
    if window_hours <= 0 or min_shared < 1:
        raise ValueError('Positive time window and shared-transfer count required')
    blocks = sorted(blocks, key=lambda block: (block['day'], int(block['seed_id'])))
    if len({(block['day'], block['seed_id']) for block in blocks}) != len(blocks):
        raise ValueError('Duplicate seed blocks')
    if any(block['prediction']['label'] != 1 for block in blocks):
        raise ValueError('Case merging requires flagged seeds')
    parents = list(range(len(blocks)))
    def find(index):
        while parents[index] != index:
            index = parents[index]
        return index
    def times(index):
        return [float(row['timeStamp']) for row in blocks[index]['transactions'] if row['index'] == blocks[index]['seed_id']]
    def keys(index):
        return {(blocks[index]['day'], row['index'], row['hash']) for row in blocks[index]['transactions']}
    matches = [keys(index) for index in range(len(blocks))]
    for i in range(len(blocks)):
        for j in range(i + 1, len(blocks)):
            if len(matches[i] & matches[j]) < min_shared:
                continue
            a, b = find(i), find(j)
            if a == b:
                continue
            seed_times = [stamp for k in range(len(blocks)) if find(k) in (a, b) for stamp in times(k)]
            if max(seed_times) - min(seed_times) <= window_hours * 3600:
                parents[b] = a
    groups = {}
    for index, block in enumerate(blocks):
        groups.setdefault(find(index), []).append(block)
    results = []
    for group in groups.values():
        case = deepcopy(group[0])
        day = case['day']
        seed_ids = sorted((block['seed_id'] for block in group), key=int)
        case['case_id'] = 'case_' + hashlib.sha256(json.dumps([day, seed_ids]).encode()).hexdigest()[:16]
        case['seed_ids'] = seed_ids
        case['seed_predictions'] = [{'index': block['seed_id'], **block['prediction']} for block in group]
        case['merge_policy'] = {'minimum_shared_transaction_ids': min_shared, 'maximum_seed_span_hours': window_hours,
            'scope': 'selected flagged seeds only; shared addresses alone do not merge cases',
            'interpretation': 'overlapping investigation evidence, not proof of common ownership or laundering'}
        combined = {}
        for block in group:
            for row in block['transactions']:
                key = row['index']
                if key in combined:
                    for field in ('hash', 'from', 'to', 'value', 'timeStamp'):
                        if combined[key].get(field) != row.get(field):
                            raise ValueError('Conflicting transaction evidence across seed blocks')
                    combined[key]['relations'] = sorted(set(combined[key]['relations']) | set(row['relations']))
                    combined[key]['depth'] = min(combined[key]['depth'], row['depth'])
                else:
                    combined[key] = deepcopy(row)
        case['transactions'] = sorted(combined.values(), key=lambda row: (float(row['timeStamp']), int(row['index'])))
        for row in case['transactions']:
            if row['index'] in seed_ids:
                row['depth'] = 0
                row['relations'] = sorted(set(row['relations']) | {'seed'})
        case['coverage']['max_transactions_per_seed'] = max(block['coverage']['max_transactions'] for block in group)
        case['coverage']['max_transactions'] = sum(block['coverage']['max_transactions'] for block in group)
        for name in ('missing_files', 'truncated'):
            case['coverage'][name] = sorted({value for block in group for value in block['coverage'][name]})
        case['coverage']['source_files'] = list({row['file']: row for block in group for row in block['coverage']['source_files']}.values())
        case['coverage']['narrative_truncated'] = any(block['coverage']['narrative_truncated'] for block in group)
        case['flow_pattern'] = ' / '.join(sorted({block['flow_pattern'] for block in group}))
        case['seed_narrative'] = '\n\n'.join(f"Seed {block['seed_id']}: {block['seed_narrative']}" for block in group)
        case['limitations'].append('Only selected seeds are merged. This is not an exhaustive case across the dataset; the displayed score belongs to the anchor seed, not the whole case.')
        results.append(case)
    return results


def build_cases(engine, queries, output_root, days=('first', 'second', 'third'), mode='offline',
                gemini_model=None, window_hours=24, min_shared=1, max_hops=2,
                max_transactions=120, max_seeds=20):
    if len(queries) > max_seeds or not queries:
        raise ValueError(f'Select between 1 and {max_seeds} queries for a bounded demo batch')
    predictions = {}
    for query in queries:
        for prediction in engine.predict(query, days, test_only=True):
            predictions[(prediction['day'], prediction['edge_id'])] = prediction
    if len(predictions) > max_seeds:
        raise ValueError('Queries resolve to too many transfer rows; narrow the day or transaction selection')
    seeds_by_day = {}
    for day, key in predictions:
        seeds_by_day.setdefault(day, set()).add(key)
    seeds_by_day = {day: semantic_lookup(engine.root, day, keys) for day, keys in seeds_by_day.items()}
    blocks = []
    normal = []
    for (day, key), prediction in predictions.items():
        if prediction['pred_label'] != 1:
            normal.append(prediction)
            continue
        seed = seeds_by_day[day][key]
        block = collect_evidence(engine.root, day, seed, prediction, max_hops=max_hops, max_transactions=max_transactions)
        block['prediction'].update({name: prediction[name] for name in ('origin', 'model_family', 'weights_sha256', 'features_sha256')})
        blocks.append(block)
    output_root = Path(output_root).resolve()
    if any(root == output_root or root in output_root.parents for root in engine.roots):
        raise ValueError('Case outputs must be separate from trained model folders')
    output_root.mkdir(parents=True, exist_ok=True)
    identity = {'dataset_root': str(engine.root), 'model_roots': [str(root) for root in engine.roots], 'family': engine.family}
    identity_path = output_root / 'case_experiment.json'
    if identity_path.exists() and json.loads(identity_path.read_text()) != identity:
        raise ValueError('Case output folder belongs to another model; choose a separate output folder')
    save_json(identity_path, identity)
    save_json(output_root / 'latest_inference.json', list(predictions.values()))
    cases = merge_cases(blocks, window_hours, min_shared)
    for case in cases:
        directory = output_root / case['case_id']
        save_json(directory / 'evidence.json', case)
        atomic_text(directory / 'prompt.txt', make_prompt(case))
        analysis, provenance = report_analysis(case, directory, mode, gemini_model)
        save_json(directory / 'report.json', {'analysis': analysis, 'provenance': provenance})
        render_report(case, analysis, provenance, directory / 'report.html')
    links = [output_root / case['case_id'] / 'report.html' for case in cases]
    atomic_text(output_root / 'index.html', '<!doctype html><meta charset="utf-8"><h1>Investigation cases</h1><ul>' +
        ''.join(f'<li><a href="{path.parent.name}/report.html">{path.parent.name}</a></li>' for path in links) + '</ul>')
    return {'predictions': list(predictions.values()), 'not_flagged': normal,
            'cases': [{'case_id': case['case_id'], 'seed_ids': case['seed_ids'], 'transaction_count': len(case['transactions']),
                       'html': str(output_root / case['case_id'] / 'report.html')} for case in cases]}
