"""Hash lookup and fresh P4 inference using existing Bybit feature Parquets."""
import argparse
from contextlib import closing
import json
from pathlib import Path
import re
import sqlite3

import numpy as np
import pandas as pd
import pyarrow.parquet as pq
import torch

from flowshield_graphsage_pipeline import FusionConfig, FlowShieldFusion, record


class BybitInference:
    def __init__(self, dataset_root, fusion_roots, cache_root, family='GraphSAGE', device='cpu'):
        if family not in ('GraphSAGE', 'GAT'):
            raise ValueError('Expected GraphSAGE or GAT')
        self.root = Path(dataset_root).resolve()
        self.roots = [Path(root).resolve() for root in fusion_roots]
        self.cache = Path(cache_root).resolve()
        self.cache.mkdir(parents=True, exist_ok=True)
        self.family = family
        self.device = torch.device(device)
        self.loaded, self.verified, self.indexed = {}, {}, {}

    def locate(self, relative):
        paths = [root / relative for root in self.roots if (root / relative).is_file()]
        if not paths:
            raise FileNotFoundError(f'Missing P4 artifact: {relative}. Check all extracted archive parts.')
        if len(paths) > 1 and len({record(path)['sha256'] for path in paths}) != 1:
            raise ValueError(f'Conflicting artifacts across archive parts: {relative}')
        return paths[0]

    def verify(self, path, expected):
        stamp = (str(path), path.stat().st_size, path.stat().st_mtime_ns)
        if self.verified.get(stamp) != expected:
            print(f'Verifying {path.name}', flush=True)
            if record(path) != expected:
                raise ValueError(f'Artifact checksum mismatch: {path}')
            self.verified[stamp] = expected

    def load_day(self, day):
        if day not in ('first', 'second', 'third'):
            raise ValueError('Unsupported Bybit day')
        if day in self.loaded:
            return self.loaded[day]
        complete = json.loads(self.locate(f'{day}_day/complete.json').read_text(encoding='utf-8'))
        config = FusionConfig(**complete['identity']['config'])
        for name in ('best_edge_classifier.pt', 'best_model_metadata.json', 'normalization.npz', 'normalization_metadata.json'):
            self.verify(self.locate(f'{day}_day/{name}'), complete['artifacts'][name])
        manifest = json.loads(self.locate(f'prepared/{day}_day/prepared_manifest.json').read_text(encoding='utf-8'))
        if manifest['identity'] != complete['identity']['prepared']:
            raise ValueError('Prepared features do not belong to this classifier')
        features = self.locate(f'prepared/{day}_day/{day}_day_llama_{self.family.lower()}.parquet')
        self.verify(features, manifest['artifact'])
        norm_meta = json.loads(self.locate(f'{day}_day/normalization_metadata.json').read_text(encoding='utf-8'))
        if norm_meta['identity'] != complete['identity']:
            raise ValueError('Normalization belongs to another model')
        with np.load(self.locate(f'{day}_day/normalization.npz'), allow_pickle=False) as saved:
            norm = {key: saved[key] for key in saved.files}
        for name, dimension in (('text', config.text_dim), ('graph', config.graph_dim)):
            for suffix in ('mean', 'std'):
                value = norm[f'{name}_{suffix}']
                if value.shape != (dimension,) or not np.isfinite(value).all():
                    raise ValueError('Invalid normalization arrays')
            if (norm[f'{name}_std'] <= 0).any():
                raise ValueError('Normalization standard deviations must be positive')
        model = FlowShieldFusion(config).to(self.device)
        model.load_state_dict(torch.load(self.locate(f'{day}_day/best_edge_classifier.pt'), map_location=self.device, weights_only=True))
        model.eval()
        result = {'model': model, 'config': config, 'normalization': norm, 'features': features,
                  'feature_sha': manifest['artifact']['sha256'], 'weights_sha': complete['artifacts']['best_edge_classifier.pt']['sha256']}
        self.loaded[day] = result
        return result

    def index_day(self, day):
        if day in self.indexed:
            return self.indexed[day]
        data = self.load_day(day)
        semantic = self.root / 'semantic_awareness' / f'{day}_day_tx_with_semantic_type.csv'
        source = {'index_version': 2, 'feature_sha': data['feature_sha'], 'semantic': record(semantic)}
        path = self.cache / f'{self.family}_{day}_hash_lookup.sqlite'
        connection = sqlite3.connect(path)
        try:
            connection.execute('CREATE TABLE IF NOT EXISTS metadata (identity TEXT)')
            old = connection.execute('SELECT identity FROM metadata').fetchone()
            if old and json.loads(old[0]) == source:
                self.indexed[day] = path
                return path
            print(f'Building {day} day hash lookup (one-time)', flush=True)
            with connection:
                connection.execute('DROP TABLE IF EXISTS transactions')
                connection.execute('CREATE TABLE transactions (id INTEGER PRIMARY KEY, hash TEXT, row_group INTEGER, row_offset INTEGER, transaction_type TEXT)')
                parquet = pq.ParquetFile(data['features'])
                for group in range(parquet.num_row_groups):
                    ids = parquet.read_row_group(group, columns=['index']).column('index').to_pylist()
                    connection.executemany('INSERT INTO transactions VALUES (?, NULL, ?, ?, NULL)',
                                           [(int(key), group, offset) for offset, key in enumerate(ids)])
                for chunk in pd.read_csv(semantic, usecols=lambda name: name in ('index', 'hash', 'transaction_type'), dtype={'index': 'int64', 'hash': str}, chunksize=20000):
                    if chunk['index'].duplicated().any():
                        raise ValueError('Duplicate semantic transaction IDs')
                    connection.executemany('UPDATE transactions SET hash=?, transaction_type=? WHERE id=?',
                                           [(str(row.hash).lower(), str(getattr(row, 'transaction_type', 'Unknown')), int(row.index)) for row in chunk.itertuples(index=False)])
                if connection.execute('SELECT COUNT(*) FROM transactions WHERE hash IS NULL').fetchone()[0]:
                    raise ValueError('Feature IDs missing from semantic transaction table')
                connection.execute('CREATE INDEX transaction_hash ON transactions(hash)')
                connection.execute('DELETE FROM metadata')
                connection.execute('INSERT INTO metadata VALUES (?)', (json.dumps(source, sort_keys=True),))
            self.indexed[day] = path
            return path
        finally:
            connection.close()

    def predict(self, query, days=('first', 'second', 'third'), test_only=True):
        query = str(query).strip().lower()
        is_hash = bool(re.fullmatch(r'0x[0-9a-f]{64}', query))
        if not is_hash and not re.fullmatch(r'\d+', query):
            raise ValueError('Enter a full Ethereum transaction hash or dataset transaction ID')
        results = []
        for day in days:
            database = self.index_day(day)
            with closing(sqlite3.connect(database)) as connection:
                matches = connection.execute('SELECT id,hash,row_group,row_offset,transaction_type FROM transactions WHERE ' +
                    ('hash=?' if is_hash else 'id=?'), (query if is_hash else int(query),)).fetchall()
            if not matches:
                continue
            loaded = self.load_day(day)
            config, norm = loaded['config'], loaded['normalization']
            columns = ['index', 'split', *[f'dim_{i}' for i in range(config.text_dim)], *map(str, range(config.graph_dim))]
            parquet = pq.ParquetFile(loaded['features'])
            for key, tx_hash, group, offset, transaction_type in matches:
                row = parquet.read_row_group(group, columns=columns).slice(offset, 1).to_pandas()
                if int(row.iloc[0]['index']) != key:
                    raise ValueError('Hash index no longer matches prepared features')
                split = str(row.iloc[0]['split'])
                if test_only and split != 'test':
                    continue
                tensors = []
                for name, names in (('text', [f'dim_{i}' for i in range(config.text_dim)]), ('graph', list(map(str, range(config.graph_dim))))):
                    values = row[names].to_numpy(dtype=np.float32)
                    values = (values - norm[f'{name}_mean']) / norm[f'{name}_std']
                    if not np.isfinite(values).all():
                        raise ValueError('Features contain non-finite values')
                    tensors.append(torch.from_numpy(np.ascontiguousarray(values)).to(self.device))
                with torch.inference_mode():
                    probabilities = torch.softmax(loaded['model'](*tensors), dim=1)[0].cpu().numpy()
                results.append({'day': day, 'edge_id': str(key), 'hash': tx_hash, 'split': split,
                    'transaction_type': transaction_type or 'Unknown',
                    'pred_label': int(probabilities.argmax()), 'prob_0': float(probabilities[0]), 'prob_1': float(probabilities[1]),
                    'origin': 'fresh P4 inference using saved text and graph features', 'model_family': self.family,
                    'weights_sha256': loaded['weights_sha'], 'features_sha256': loaded['feature_sha']})
        if not results:
            raise LookupError('Transaction is outside the selected Bybit dataset/test partition. No prediction was fabricated.')
        return results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('query', help='Transaction hash or dataset ID')
    parser.add_argument('--dataset-root', type=Path, default=Path(r'G:\Bybit_EC\Bybit_EC'))
    parser.add_argument('--fusion-roots', nargs='+', type=Path, required=True)
    parser.add_argument('--family', choices=['GraphSAGE', 'GAT'], default='GraphSAGE')
    parser.add_argument('--cache-root', type=Path, default=Path('.inference_cache'))
    parser.add_argument('--days', nargs='+', default=['first', 'second', 'third'])
    parser.add_argument('--include-training', action='store_true')
    args = parser.parse_args()
    engine = BybitInference(args.dataset_root, args.fusion_roots, args.cache_root, args.family)
    print(json.dumps(engine.predict(args.query, args.days, not args.include_training), indent=2))


if __name__ == '__main__':
    main()
