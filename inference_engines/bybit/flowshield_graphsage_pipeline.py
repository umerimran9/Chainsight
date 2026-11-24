"""Frozen Llama + GraphSAGE features, saved GraphSAGE splits, and P4 training.

The separate notebook embeds this file. Preparation and training are per day;
large feature tables are streamed and locally memory-mapped, not put on GPU.
"""

from dataclasses import asdict, dataclass
import hashlib
import json
import os
from pathlib import Path
import random
import shutil
import tempfile
import time

import numpy as np
import pandas as pd
import pyarrow as pa
import pyarrow.parquet as pq
from sklearn.metrics import average_precision_score, roc_auc_score
import torch
from torch import nn
from torch.nn import functional as F


PIPELINE_VERSION = 1
DAYS = ("first", "second", "third")
SPLIT_NAMES = ("train", "validation", "test")


@dataclass(frozen=True)
class FusionConfig:
    text_dim: int = 4096
    graph_dim: int = 32
    projection_dim: int = 256
    hidden_dim: int = 64
    heads: int = 4
    dropout: float = 0.1
    runs: int = 3
    max_epochs: int = 50
    patience: int = 10
    batch_size: int = 256
    learning_rate: float = 1e-3
    weight_decay: float = 0.0
    grad_clip: float = 5.0
    weighted_loss: bool = True
    standardize: bool = True
    model_seed: int = 42
    prepare_batch_size: int = 4096
    cache_batch_size: int = 4096
    checkpoint_every: int = 5
    log_every: int = 1

    def validate(self):
        positive = ("text_dim", "graph_dim", "projection_dim", "hidden_dim", "heads", "runs", "max_epochs",
                    "patience", "batch_size", "prepare_batch_size", "cache_batch_size", "checkpoint_every", "log_every")
        if any(getattr(self, name) < 1 for name in positive) or self.projection_dim % self.heads:
            raise ValueError("Dimensions/counts must be positive; projection_dim must be divisible by heads")
        if not 0 <= self.dropout < 1 or self.learning_rate <= 0 or self.weight_decay < 0 or self.grad_clip <= 0:
            raise ValueError("Invalid optimization settings")

    def settings(self):
        return {name: value for name, value in asdict(self).items()
                if name not in {"prepare_batch_size", "cache_batch_size", "checkpoint_every", "log_every"}}


def atomic_write(path, write):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f"{path.name}.{os.getpid()}.tmp")
    try:
        write(temporary)
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def save_json(path, value):
    atomic_write(path, lambda temporary: temporary.write_text(json.dumps(value, indent=2, allow_nan=False), encoding="utf-8"))


def save_torch(path, value):
    atomic_write(path, lambda temporary: torch.save(value, temporary))


def record(path, show_progress=False):
    path = Path(path)
    digest = hashlib.sha256()
    size, processed, last_log = path.stat().st_size, 0, time.monotonic()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(4 * 1024 * 1024), b""):
            digest.update(block)
            processed += len(block)
            if show_progress and time.monotonic() - last_log >= 10:
                print(f"Verifying {path.name}: {processed / 2**20:,.0f}/{size / 2**20:,.0f} MiB", flush=True)
                last_log = time.monotonic()
    return {"bytes": path.stat().st_size, "sha256": digest.hexdigest()}


def input_records(paths, cache_file):
    """Reuse input hashes only while the file's size and modification time match."""
    cached = json.loads(cache_file.read_text()) if cache_file.is_file() else {}
    result, updated = {}, {}
    for name, path in paths.items():
        stat = path.stat()
        stamp = {"bytes": stat.st_size, "mtime_ns": stat.st_mtime_ns}
        previous = cached.get(name, {})
        digest = previous.get("sha256") if all(previous.get(key) == value for key, value in stamp.items()) else None
        if digest is None:
            print(f"Hashing {path.name}", flush=True)
            digest = record(path, show_progress=True)["sha256"]
        updated[name] = {**stamp, "sha256": digest}
        result[name] = {"bytes": stat.st_size, "sha256": digest}
    save_json(cache_file, updated)
    return result


def integer_values(series, name):
    values = pd.to_numeric(series, errors="raise")
    array = values.to_numpy()
    if values.isna().any() or not np.isfinite(array).all():
        raise ValueError(f"Missing/non-finite {name}")
    if not pd.api.types.is_integer_dtype(values.dtype) and np.any(array != np.floor(array)):
        raise ValueError(f"Fractional {name}")
    if len(array) and (array.min() < -(2**63) or array.max() > 2**63 - 1):
        raise ValueError(f"{name} outside int64 range")
    return values.to_numpy(dtype=np.int64)


def source_paths(root, day):
    source = Path(root) / "Graph_data" / "GraphSAGE" / f"{day}_day"
    return {"text": Path(root) / "semantics" / f"{day}_day_semantics_flow_embedding_with_label.parquet",
            "graph": source / "edge_embeddings_best_run.csv", "assignment": source / "split_assignment.csv",
            "splits": source / "splits.npz", "split_metadata": source / "split_metadata.json",
            "gnn_complete": source / "complete.json", "gnn_metrics": source / "metrics.json",
            "gnn_predictions": source / "all_edges_prediction.csv"}


def validate_sources(paths, records, config):
    complete = json.loads(paths["gnn_complete"].read_text())
    for name in ("graph", "assignment", "splits", "split_metadata", "gnn_metrics", "gnn_predictions"):
        expected = complete.get("artifacts", {}).get(paths[name].name)
        if expected != records[name]:
            raise ValueError(f"GraphSAGE output checksum mismatch: {paths[name]}")
    graph = pd.read_csv(paths["graph"], dtype={str(i): "float32" for i in range(config.graph_dim)})
    columns = ["edge_id", *map(str, range(config.graph_dim))]
    if graph.columns.tolist() != columns or graph.empty:
        raise ValueError("GraphSAGE table must contain edge_id and the expected graph features")
    graph_ids = integer_values(graph["edge_id"], "GraphSAGE ID")
    if len(np.unique(graph_ids)) != len(graph_ids) or not np.isfinite(graph.iloc[:, 1:].to_numpy()).all():
        raise ValueError("Duplicate graph IDs or non-finite graph features")
    assignment = pd.read_csv(paths["assignment"])
    assignment["index"] = integer_values(assignment["index"], "split ID")
    if (assignment["index"].duplicated().any() or len(assignment) != len(graph)
            or set(assignment["index"]) != set(graph_ids)):
        raise ValueError("Saved split IDs do not match GraphSAGE features exactly")
    assignment = assignment.set_index("index").reindex(graph_ids)
    if not assignment["split"].isin(SPLIT_NAMES).all() or not assignment["tx_label"].isin([0, 1]).all():
        raise ValueError("Invalid saved split names or binary labels")
    metadata = json.loads(paths["split_metadata"].read_text())
    digest = hashlib.sha256()
    with np.load(paths["splits"], allow_pickle=False) as saved:
        all_positions = []
        for name in SPLIT_NAMES:
            positions, ids = saved[f"{name}_idx"], saved[f"{name}_edge_id"]
            if positions.ndim != 1 or positions.dtype != np.int64 or not len(positions):
                raise ValueError("Invalid saved split positions")
            if np.any(positions < 0) or np.any(positions >= len(graph)):
                raise ValueError("Saved split index is outside the graph")
            if not np.array_equal(graph_ids[positions], ids) or not assignment.iloc[positions]["split"].eq(name).all():
                raise ValueError("Saved split arrays and CSV membership disagree")
            if set(assignment.iloc[positions]["tx_label"]) != {0, 1}:
                raise ValueError("Every partition must contain both classes")
            digest.update(name.encode("ascii"))
            digest.update(np.asarray(ids, dtype="<i8").tobytes())
            all_positions.append(positions)
        if not np.array_equal(np.sort(np.concatenate(all_positions)), np.arange(len(graph))):
            raise ValueError("Saved splits do not partition every transaction exactly once")
    if digest.hexdigest() != metadata["fingerprint"]:
        raise ValueError("GraphSAGE split fingerprint mismatch")
    return graph_ids, graph.iloc[:, 1:].to_numpy(dtype=np.float32), assignment, metadata["fingerprint"]


def prepare_day(root, output_root, day, config):
    paths = source_paths(root, day)
    for path in paths.values():
        if not path.is_file():
            raise FileNotFoundError(f"Required input missing: {path}")
    destination = Path(output_root) / "prepared" / f"{day}_day"
    destination.mkdir(parents=True, exist_ok=True)
    records = input_records(paths, destination / "source_hashes.json")
    identity = {"version": PIPELINE_VERSION, "inputs": records, "text_dim": config.text_dim, "graph_dim": config.graph_dim}
    manifest_path = destination / "prepared_manifest.json"
    combined = destination / f"{day}_day_llama_graphsage.parquet"
    if manifest_path.is_file():
        manifest = json.loads(manifest_path.read_text())
        if manifest["identity"] != identity:
            raise ValueError("Preparation inputs changed. Use a new output root to preserve the previous experiment.")
        if combined.is_file() and record(combined, show_progress=True) == manifest["artifact"]:
            print(f"Reusing prepared {day} day ({manifest['rows']:,} rows)", flush=True)
            return combined, manifest
    graph_ids, graph_features, assignment, split_hash = validate_sources(paths, records, config)
    text_columns = [f"dim_{i}" for i in range(config.text_dim)]
    graph_columns = list(map(str, range(config.graph_dim)))
    parquet = pq.ParquetFile(paths["text"])
    if parquet.metadata.num_rows != len(graph_ids) or not set(["index", "tx_label", *text_columns]).issubset(parquet.schema_arrow.names):
        raise ValueError("Text table row count/feature columns do not match GraphSAGE")
    names = ["index", *text_columns, *graph_columns, "tx_label", "binary_label", "split"]
    schema = pa.schema([pa.field("index", pa.int64()), *[pa.field(name, pa.float32()) for name in text_columns + graph_columns],
                        pa.field("tx_label", pa.int64()), pa.field("binary_label", pa.int64()), pa.field("split", pa.string())])
    graph_index = pd.Index(graph_ids)
    seen = np.zeros(len(graph_ids), dtype=bool)
    binary_labels = assignment["tx_label"].to_numpy(dtype=np.int64)
    memberships = assignment["split"].to_numpy()
    temporary = combined.with_name(combined.name + ".tmp")
    rows = 0
    try:
        with pq.ParquetWriter(temporary, schema, compression="zstd", compression_level=3) as writer:
            for batch in parquet.iter_batches(batch_size=config.prepare_batch_size, columns=["index", *text_columns, "tx_label"], use_threads=False):
                ids = integer_values(batch.column(0).to_pandas(), "text ID")
                positions = graph_index.get_indexer(ids)
                if np.any(positions < 0) or len(np.unique(positions)) != len(positions) or seen[positions].any():
                    raise ValueError("Missing, extra or duplicated text IDs; no inner-join row dropping is allowed")
                original = integer_values(batch.column(batch.num_columns - 1).to_pandas(), "text label")
                if not np.isin(original, [0, 1, 2]).all() or not np.array_equal((original > 0).astype(int), binary_labels[positions]):
                    raise ValueError("Text and GraphSAGE labels disagree")
                table = pa.Table.from_batches([batch]).select(text_columns).cast(pa.schema([pa.field(name, pa.float32()) for name in text_columns]))
                matrix = table.to_pandas().to_numpy(dtype=np.float32, copy=False)
                if not np.isfinite(matrix).all():
                    raise ValueError("Text embeddings contain non-finite values")
                arrays = [pa.array(ids), *[table.column(name) for name in text_columns],
                          *[pa.array(graph_features[positions, i]) for i in range(config.graph_dim)],
                          pa.array(original), pa.array(binary_labels[positions]), pa.array(memberships[positions])]
                writer.write_table(pa.Table.from_arrays(arrays, schema=schema))
                seen[positions] = True
                rows += len(ids)
                if rows == len(ids) or rows % (config.prepare_batch_size * 10) == 0:
                    print(f"Preparing {day}: {rows:,}/{len(graph_ids):,} rows", flush=True)
        if rows != len(graph_ids) or not seen.all():
            raise ValueError("Prepared table is missing transactions")
        source_stamps = json.loads((destination / "source_hashes.json").read_text())
        if any(path.stat().st_size != source_stamps[name]["bytes"] or path.stat().st_mtime_ns != source_stamps[name]["mtime_ns"]
               for name, path in paths.items()):
            raise RuntimeError("An input changed during preparation; finish writing inputs before rerunning")
        os.replace(temporary, combined)
    finally:
        temporary.unlink(missing_ok=True)
    manifest = {"identity": identity, "rows": rows, "split_fingerprint": split_hash,
                "artifact": record(combined, show_progress=True), "columns": names,
                "id_join": "exact one-to-one", "labels_checked": True,
                "original_gcn_features_excluded": True,
                "split_counts": {name: int(assignment["split"].eq(name).sum()) for name in SPLIT_NAMES},
                "source_graphsage_run": json.loads(paths["gnn_complete"].read_text())["selected_run"]}
    save_json(manifest_path, manifest)
    print(f"Prepared {combined}", flush=True)
    return combined, manifest


class MemoryFeatures:
    """Only batches are copied into tensors; the complete table stays on local disk."""
    def __init__(self, parquet_path, cache_dir, config):
        parquet = pq.ParquetFile(parquet_path)
        self.size = parquet.metadata.num_rows
        required = self.size * ((config.text_dim + config.graph_dim) * 4 + 3 * 8)
        if shutil.disk_usage(cache_dir).free < required * 1.05:
            raise OSError(f"Insufficient local cache space: need approximately {required / 2**30:.2f} GiB. Change CACHE_ROOT.")
        self.arrays = {}
        shapes = {"text": (self.size, config.text_dim), "graph": (self.size, config.graph_dim),
                  "labels": (self.size,), "ids": (self.size,), "split": (self.size,)}
        for name, shape in shapes.items():
            dtype = np.float32 if name in {"text", "graph"} else np.int64
            self.arrays[name] = np.lib.format.open_memmap(Path(cache_dir) / f"{name}.npy", mode="w+", dtype=dtype, shape=shape)
        text = [f"dim_{i}" for i in range(config.text_dim)]
        graph = list(map(str, range(config.graph_dim)))
        offset = 0
        try:
            for batch in parquet.iter_batches(batch_size=config.cache_batch_size, use_threads=False):
                frame = batch.to_pandas()
                stop = offset + len(frame)
                self.arrays["text"][offset:stop] = frame[text].to_numpy(dtype=np.float32)
                self.arrays["graph"][offset:stop] = frame[graph].to_numpy(dtype=np.float32)
                self.arrays["labels"][offset:stop] = frame["binary_label"].to_numpy(dtype=np.int64)
                self.arrays["ids"][offset:stop] = frame["index"].to_numpy(dtype=np.int64)
                self.arrays["split"][offset:stop] = frame["split"].map({name: i for i, name in enumerate(SPLIT_NAMES)}).to_numpy(dtype=np.int64)
                offset = stop
                if offset == len(frame) or offset % (config.cache_batch_size * 20) == 0:
                    print(f"Local feature cache: {offset:,}/{self.size:,} rows", flush=True)
            for array in self.arrays.values():
                array.flush()
            self.splits = {name: np.flatnonzero(self.arrays["split"] == i) for i, name in enumerate(SPLIT_NAMES)}
        except BaseException:
            self.close()
            raise

    def batch(self, positions, normalization, device):
        text = np.asarray(self.arrays["text"][positions], dtype=np.float32)
        graph = np.asarray(self.arrays["graph"][positions], dtype=np.float32)
        text = (text - normalization["text_mean"]) / normalization["text_std"]
        graph = (graph - normalization["graph_mean"]) / normalization["graph_std"]
        return (torch.from_numpy(np.ascontiguousarray(text)).to(device),
                torch.from_numpy(np.ascontiguousarray(graph)).to(device),
                torch.from_numpy(np.asarray(self.arrays["labels"][positions])).to(device))

    def close(self):
        for array in self.arrays.values():
            if getattr(array, "_mmap", None) is not None:
                array._mmap.close()
        self.arrays.clear()


def normalization_for(data, output_dir, identity, config):
    path, metadata = output_dir / "normalization.npz", output_dir / "normalization_metadata.json"
    if path.is_file() and metadata.is_file():
        saved = json.loads(metadata.read_text())
        if saved["identity"] != identity or record(path) != saved["artifact"]:
            raise ValueError("Feature normalization belongs to another experiment or is damaged")
        with np.load(path, allow_pickle=False) as values:
            return {name: values[name] for name in values.files}
    values = {}
    indices = data.splits["train"]
    for name in ("text", "graph"):
        dimension = data.arrays[name].shape[1]
        total, squares = np.zeros(dimension), np.zeros(dimension)
        if config.standardize:
            for start in range(0, len(indices), config.cache_batch_size):
                batch = np.asarray(data.arrays[name][indices[start:start + config.cache_batch_size]], dtype=np.float64)
                total += batch.sum(axis=0)
                squares += np.square(batch).sum(axis=0)
            mean = total / len(indices)
            std = np.sqrt(np.maximum(squares / len(indices) - mean**2, 0))
            std[std < 1e-6] = 1
        else:
            mean, std = np.zeros(dimension), np.ones(dimension)
        values[f"{name}_mean"], values[f"{name}_std"] = mean.astype(np.float32), std.astype(np.float32)
    def write(temporary):
        with temporary.open("wb") as handle:
            np.savez(handle, **values)
    atomic_write(path, write)
    save_json(metadata, {"identity": identity, "artifact": record(path), "fit_partition": "train"})
    return values


class BiCrossFusion(nn.Module):
    def __init__(self, dimension, heads, dropout):
        super().__init__()
        self.attn_s2t = nn.MultiheadAttention(dimension, heads, dropout=dropout, batch_first=True)
        self.attn_t2s = nn.MultiheadAttention(dimension, heads, dropout=dropout, batch_first=True)
        self.norm = nn.LayerNorm(dimension * 2)

    def forward(self, graph, text):
        graph_to_text, _ = self.attn_s2t(graph.unsqueeze(1), text.unsqueeze(1), text.unsqueeze(1), need_weights=False)
        text_to_graph, _ = self.attn_t2s(text.unsqueeze(1), graph.unsqueeze(1), graph.unsqueeze(1), need_weights=False)
        return self.norm(torch.cat((graph_to_text.squeeze(1), text_to_graph.squeeze(1)), dim=1))


class FlowShieldFusion(nn.Module):
    def __init__(self, config):
        super().__init__()
        self.llm_proj = nn.Linear(config.text_dim, config.projection_dim)
        self.struct_proj = nn.Linear(config.graph_dim, config.projection_dim)
        self.cross = BiCrossFusion(config.projection_dim, config.heads, config.dropout)
        self.classifier = nn.Sequential(nn.Linear(config.projection_dim * 2, config.hidden_dim), nn.ReLU(), nn.Linear(config.hidden_dim, 2))

    def forward(self, text, graph):
        return self.classifier(self.cross(self.struct_proj(graph), self.llm_proj(text)))


def cpu_tree(value):
    if torch.is_tensor(value):
        return value.detach().cpu().clone()
    if isinstance(value, dict):
        return {key: cpu_tree(item) for key, item in value.items()}
    if isinstance(value, list):
        return [cpu_tree(item) for item in value]
    if isinstance(value, tuple):
        return tuple(cpu_tree(item) for item in value)
    return value


def seed_everything(seed):
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(seed)
    torch.backends.cudnn.benchmark = False


def capture_rng():
    return {"python": random.getstate(), "numpy": np.random.get_state(), "torch": torch.get_rng_state(),
            "cuda": torch.cuda.get_rng_state_all() if torch.cuda.is_available() else None}


def restore_rng(state):
    random.setstate(state["python"])
    np.random.set_state(state["numpy"])
    torch.set_rng_state(state["torch"].cpu())
    if state["cuda"] and torch.cuda.is_available() and len(state["cuda"]) == torch.cuda.device_count():
        torch.cuda.set_rng_state_all([item.cpu() for item in state["cuda"]])


def confusion_metrics(confusion):
    confusion = np.asarray(confusion, dtype=np.int64)
    support, predicted = confusion.sum(axis=1), confusion.sum(axis=0)
    correct = np.diag(confusion).astype(float)
    precision = np.divide(correct, predicted, out=np.zeros(2), where=predicted > 0)
    recall = np.divide(correct, support, out=np.zeros(2), where=support > 0)
    f1 = np.divide(2 * precision * recall, precision + recall, out=np.zeros(2), where=precision + recall > 0)
    return {"accuracy": float(correct.sum() / support.sum()), "macro_f1": float(f1.mean()),
            "weighted_f1": float(np.average(f1, weights=support)), "positive_f1": float(f1[1]),
            "positive_precision": float(precision[1]), "positive_recall": float(recall[1]),
            "confusion_matrix": confusion.tolist()}


def class_weights(data, config, device):
    counts = np.bincount(np.asarray(data.arrays["labels"][data.splits["train"]]), minlength=2)
    if (counts == 0).any():
        raise ValueError("Training partition must contain both classes")
    values = counts.sum() / (2 * counts) if config.weighted_loss else np.ones(2)
    return torch.tensor(values, dtype=torch.float32, device=device)


def pass_batches(model, data, indices, normalization, weights, config, device, optimizer=None, collect_predictions=False):
    training = optimizer is not None
    model.train(training)
    order = np.random.permutation(indices) if training else indices
    confusion = torch.zeros((2, 2), dtype=torch.long, device=device)
    numerator = torch.zeros((), device=device)
    denominator = torch.zeros((), device=device)
    probabilities = []
    for start in range(0, len(order), config.batch_size):
        text, graph, labels = data.batch(order[start:start + config.batch_size], normalization, device)
        with torch.set_grad_enabled(training):
            if training:
                optimizer.zero_grad(set_to_none=True)
            logits = model(text, graph)
            loss_sum = F.cross_entropy(logits, labels, weight=weights, reduction="sum")
            weight_sum = weights[labels].sum()
            loss = loss_sum / weight_sum
            if not torch.isfinite(loss):
                raise FloatingPointError("Non-finite loss; the previous durable checkpoint is preserved")
            if training:
                loss.backward()
                nn.utils.clip_grad_norm_(model.parameters(), config.grad_clip, error_if_nonfinite=True)
                optimizer.step()
        numerator += loss_sum.detach()
        denominator += weight_sum
        confusion += torch.bincount(labels * 2 + logits.detach().argmax(1), minlength=4).reshape(2, 2)
        if collect_predictions:
            probabilities.append(logits.detach().softmax(1).cpu().numpy())
    metrics = confusion_metrics(confusion.cpu().numpy())
    metrics["loss"] = float((numerator / denominator).cpu())
    return (metrics, np.concatenate(probabilities)) if collect_predictions else metrics


def save_training_checkpoint(path, identity, run, epoch, model, optimizer, best_state, best_metrics,
                             best_epoch, stale, history, complete):
    save_torch(path, {"identity": identity, "run": run, "epoch": epoch, "complete": complete,
        "model": cpu_tree(model.state_dict()), "optimizer": cpu_tree(optimizer.state_dict()),
        "best_model": best_state, "best_metrics": best_metrics, "best_epoch": best_epoch,
        "stale": stale, "history": history, "rng": capture_rng()})
    atomic_write(path.parent / "history.csv", lambda temporary: pd.DataFrame(history).to_csv(temporary, index=False))


def train_run(data, normalization, output_dir, identity, config, device, run):
    folder = output_dir / f"run_{run + 1:02d}"
    folder.mkdir(parents=True, exist_ok=True)
    checkpoint_path = folder / "training_checkpoint.pt"
    seed_everything(config.model_seed + run)
    model = FlowShieldFusion(config).to(device)
    optimizer = torch.optim.Adam(model.parameters(), lr=config.learning_rate, weight_decay=config.weight_decay)
    weights = class_weights(data, config, device)
    epoch, best_epoch, stale, complete = 0, 0, 0, False
    best_state, best_metrics, history = None, None, []
    if checkpoint_path.is_file():
        saved = torch.load(checkpoint_path, map_location="cpu", weights_only=False)
        if saved["identity"] != identity or saved["run"] != run:
            raise ValueError("Training inputs/settings changed; choose a new output root")
        model.load_state_dict(saved["model"])
        optimizer.load_state_dict(saved["optimizer"])
        epoch, complete = saved["epoch"], saved["complete"]
        best_state, best_metrics, best_epoch = saved["best_model"], saved["best_metrics"], saved["best_epoch"]
        stale, history = saved["stale"], saved["history"]
        restore_rng(saved["rng"])
        print(f"Fusion run {run + 1}: {'already complete' if complete else 'resuming'} at epoch {epoch}", flush=True)
    started = time.perf_counter()
    if not complete:
        for epoch in range(epoch + 1, config.max_epochs + 1):
            training = pass_batches(model, data, data.splits["train"], normalization, weights, config, device, optimizer)
            validation = pass_batches(model, data, data.splits["validation"], normalization, weights, config, device)
            improved = (best_metrics is None or validation["macro_f1"] > best_metrics["macro_f1"]
                        or (validation["macro_f1"] == best_metrics["macro_f1"] and validation["loss"] < best_metrics["loss"]))
            if improved:
                best_state, best_metrics, best_epoch, stale = cpu_tree(model.state_dict()), validation, epoch, 0
            else:
                stale += 1
            history.append({"epoch": epoch, "train_loss": training["loss"], "val_loss": validation["loss"],
                            "train_accuracy": training["accuracy"], "val_accuracy": validation["accuracy"],
                            "train_macro_f1": training["macro_f1"], "val_macro_f1": validation["macro_f1"],
                            "train_positive_f1": training["positive_f1"], "val_positive_f1": validation["positive_f1"]})
            complete = epoch == config.max_epochs or stale >= config.patience
            if epoch % config.checkpoint_every == 0 or complete:
                save_training_checkpoint(checkpoint_path, identity, run, epoch, model, optimizer,
                                         best_state, best_metrics, best_epoch, stale, history, complete)
            if epoch == 1 or epoch % config.log_every == 0 or complete:
                print(f"Run {run + 1}/{config.runs} epoch {epoch}: train loss={training['loss']:.4f}, "
                      f"val loss={validation['loss']:.4f}, macro F1={validation['macro_f1']:.4f}, "
                      f"positive F1={validation['positive_f1']:.4f}, best epoch={best_epoch}, "
                      f"elapsed={time.perf_counter() - started:.1f}s", flush=True)
            if complete:
                break
    if best_state is None:
        raise RuntimeError("No trained state exists")
    save_torch(folder / "best_model.pt", best_state)
    atomic_write(folder / "history.csv", lambda temporary: pd.DataFrame(history).to_csv(temporary, index=False))
    result = {"run": run + 1, "seed": config.model_seed + run, "best_epoch": best_epoch, "validation": best_metrics}
    save_json(folder / "validation_metrics.json", result)
    return result


def select_best_run(results):
    return max(results, key=lambda item: (item["validation"]["macro_f1"], -item["validation"]["loss"], -item["run"]))


@torch.inference_mode()
def export_predictions(model, data, normalization, output_dir, config, device, selected_run):
    model.eval()
    weights = class_weights(data, config, device)
    metrics = {"selected_run": selected_run, "selection_metric": "validation_macro_f1", "splits": {}}
    rows = []
    for split in SPLIT_NAMES:
        positions = data.splits[split]
        split_metrics, probability = pass_batches(model, data, positions, normalization, weights, config, device,
                                                  collect_predictions=True)
        labels = np.asarray(data.arrays["labels"][positions])
        split_metrics["roc_auc"] = float(roc_auc_score(labels, probability[:, 1]))
        split_metrics["average_precision"] = float(average_precision_score(labels, probability[:, 1]))
        metrics["splits"][split] = split_metrics
        rows.append(pd.DataFrame({"edge_id": np.asarray(data.arrays["ids"][positions]), "true_label": labels,
                    "pred_label": probability.argmax(1), "prob_0": probability[:, 0], "prob_1": probability[:, 1], "split": split}))
    predictions = pd.concat(rows, ignore_index=True)
    atomic_write(output_dir / "all_edges_prediction.csv", lambda temporary: predictions.to_csv(temporary, index=False, float_format="%.9g"))
    test = predictions.loc[predictions["split"] == "test"].rename(columns={"edge_id": "index"})
    atomic_write(output_dir / "test_predictions.csv", lambda temporary: test.to_csv(temporary, index=False, float_format="%.9g"))
    flagged = test.loc[test["pred_label"] == 1].sort_values("prob_1", ascending=False)
    atomic_write(output_dir / "flagged_test_transactions.csv", lambda temporary: flagged.to_csv(temporary, index=False, float_format="%.9g"))
    save_json(output_dir / "metrics.json", metrics)
    return metrics


def train_day(root, output_root, day, config, device, cache_root=None):
    prepared, manifest = prepare_day(root, output_root, day, config)
    output_dir = Path(output_root) / f"{day}_day"
    output_dir.mkdir(parents=True, exist_ok=True)
    identity = {"version": PIPELINE_VERSION, "prepared": manifest["identity"],
                "split_fingerprint": manifest["split_fingerprint"], "config": config.settings()}
    experiment_path = output_dir / "experiment.json"
    if experiment_path.is_file() and json.loads(experiment_path.read_text())["identity"] != identity:
        raise ValueError("Fusion configuration changed. Restore it or use a new output root.")
    save_json(experiment_path, {"identity": identity, "torch": torch.__version__,
        "architecture": "Original P4 bidirectional single-token attention + MLP",
        "evaluation": "Per-day transductive setup; frozen source embeddings; original GraphSAGE partitions",
        "text_encoder_training_split_verified": False})
    completion_path = output_dir / "complete.json"
    if completion_path.is_file():
        complete = json.loads(completion_path.read_text())
        if complete["identity"] == identity and all((output_dir / name).is_file() and record(output_dir / name) == value
                                                   for name, value in complete["artifacts"].items()):
            print(f"Skipping completed fusion day: {day}", flush=True)
            return complete
    if cache_root is not None:
        Path(cache_root).mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=f"flowshield_p4_{day}_", dir=cache_root) as cache_dir:
        print(f"Caching {day} day on local disk: {cache_dir}", flush=True)
        data = MemoryFeatures(prepared, cache_dir, config)
        try:
            normalization = normalization_for(data, output_dir, identity, config)
            assignment = pd.DataFrame({"index": np.asarray(data.arrays["ids"]),
                                       "tx_label": np.asarray(data.arrays["labels"]),
                                       "split": np.array(SPLIT_NAMES)[data.arrays["split"]]})
            atomic_write(output_dir / "split_assignment.csv", lambda temporary: assignment.to_csv(temporary, index=False))
            del assignment
            print(f"Fusion {day}: {data.size:,} rows; " + str({key: len(value) for key, value in data.splits.items()}), flush=True)
            results = [train_run(data, normalization, output_dir, identity, config, device, run) for run in range(config.runs)]
            selected = select_best_run(results)
            model = FlowShieldFusion(config).to(device)
            state = torch.load(output_dir / f"run_{selected['run']:02d}/best_model.pt", map_location="cpu", weights_only=True)
            model.load_state_dict(state)
            save_torch(output_dir / "best_edge_classifier.pt", cpu_tree(model.state_dict()))
            save_json(output_dir / "best_model_metadata.json", {"model_type": "flowshield_fusion", "input_dim": config.text_dim,
                "text_dim": config.text_dim, "graph_dim": config.graph_dim, "projection_dim": config.projection_dim,
                "hidden_dim": config.hidden_dim, "heads": config.heads, "selected_run": selected["run"],
                "validation": selected["validation"]})
            atomic_write(output_dir / "validation_runs.csv", lambda temporary: pd.DataFrame([
                {"run": item["run"], "seed": item["seed"], "best_epoch": item["best_epoch"], **item["validation"]}
                for item in results]).to_csv(temporary, index=False))
            metrics = export_predictions(model, data, normalization, output_dir, config, device, selected["run"])
        finally:
            data.close()
    names = ["best_edge_classifier.pt", "best_model_metadata.json", "normalization.npz", "normalization_metadata.json",
             "all_edges_prediction.csv", "test_predictions.csv", "flagged_test_transactions.csv", "metrics.json", "split_assignment.csv"]
    complete = {"identity": identity, "selected_run": selected["run"], "rows": manifest["rows"],
                "test_macro_f1": metrics["splits"]["test"]["macro_f1"],
                "artifacts": {name: record(output_dir / name) for name in names}}
    save_json(completion_path, complete)
    print(f"Completed {day}: held-out test macro F1={complete['test_macro_f1']:.4f}", flush=True)
    del model
    if device.type == "cuda":
        torch.cuda.empty_cache()
    return complete


def run_pipeline(dataset_root, output_root=None, config=None, device="auto", days=DAYS, cache_root=None, prepare_only=False):
    config = config or FusionConfig()
    config.validate()
    root = Path(dataset_root)
    output_root = Path(output_root) if output_root else root / "FlowShield_GraphSAGE"
    days = tuple(days)
    if not days or any(day not in DAYS for day in days):
        raise ValueError(f"Choose days from {DAYS}")
    missing = [str(path) for day in days for path in source_paths(root, day).values() if not path.is_file()]
    if missing:
        raise FileNotFoundError("Missing inputs; upload semantics and GraphSAGE output folders first:\n" + "\n".join(missing))
    resolved = torch.device("cuda" if torch.cuda.is_available() else "cpu") if device == "auto" else torch.device(device)
    if resolved.type == "cuda" and not torch.cuda.is_available():
        raise RuntimeError("CUDA unavailable: select a GPU runtime or set DEVICE='cpu'")
    print(f"P4 frozen-feature fusion; device={resolved}; output={output_root}", flush=True)
    results = []
    for day in days:
        if prepare_only:
            _, result = prepare_day(root, output_root, day, config)
        else:
            result = train_day(root, output_root, day, config, resolved, cache_root)
        results.append(result)
    return results


def compare_graphsage_and_fusion(dataset_root, output_root, days=DAYS, display_plots=False):
    """Descriptive comparison on identical test IDs, after validation selection."""
    import matplotlib.pyplot as plt
    from matplotlib.backends.backend_pdf import PdfPages
    from sklearn.metrics import roc_curve, precision_recall_curve
    root = Path(dataset_root)
    output_root = Path(output_root)
    destination = output_root / "performance_report"
    destination.mkdir(parents=True, exist_ok=True)
    rows, changes = [], []
    days = tuple(days)
    if not any((output_root / f"{day}_day/all_edges_prediction.csv").is_file() for day in days):
        print("No completed fusion predictions to compare yet.", flush=True)
        return pd.DataFrame(columns=["day", "model", "accuracy", "macro_f1", "positive_f1"])
    with PdfPages(destination / "comparison_graphsage_vs_flowshield.pdf") as pdf:
        for day in days:
            gnn_path = root / "Graph_data/GraphSAGE" / f"{day}_day/all_edges_prediction.csv"
            fusion_path = output_root / f"{day}_day/all_edges_prediction.csv"
            if not gnn_path.is_file() or not fusion_path.is_file():
                continue
            frames = []
            for path in (gnn_path, fusion_path):
                frame = pd.read_csv(path)
                frame = frame.loc[frame["split"] == "test"].set_index("edge_id")
                if frame.index.duplicated().any():
                    raise ValueError("Duplicate test IDs in comparison")
                frames.append(frame)
            if set(frames[0].index) != set(frames[1].index):
                raise ValueError("GraphSAGE and fusion held-out IDs differ; a fair comparison is impossible")
            frames[1] = frames[1].reindex(frames[0].index)
            if not frames[0]["true_label"].equals(frames[1]["true_label"]):
                raise ValueError("Comparison labels disagree")
            figure, axes = plt.subplots(1, 3, figsize=(16, 4.8), constrained_layout=True)
            current = []
            for name, frame, color in zip(("GraphSAGE", "Llama + GraphSAGE"), frames, ("#4c78a8", "#e45756")):
                true = frame["true_label"].to_numpy(dtype=int)
                predicted = frame["pred_label"].to_numpy(dtype=int)
                probability = frame["prob_1"].to_numpy()
                confusion = np.bincount(true * 2 + predicted, minlength=4).reshape(2, 2)
                scores = confusion_metrics(confusion)
                scores.update(roc_auc=float(roc_auc_score(true, probability)), average_precision=float(average_precision_score(true, probability)))
                rows.append({"day": day, "model": name, **{key: value for key, value in scores.items() if key != "confusion_matrix"},
                             "tn": int(confusion[0, 0]), "fp": int(confusion[0, 1]), "fn": int(confusion[1, 0]), "tp": int(confusion[1, 1])})
                current.append(scores)
                fpr, tpr, _ = roc_curve(true, probability)
                precision, recall, _ = precision_recall_curve(true, probability)
                axes[1].plot(fpr, tpr, color=color, label=f"{name}: {scores['roc_auc']:.3f}")
                axes[2].plot(recall, precision, color=color, label=f"{name}: AP={scores['average_precision']:.3f}")
            fields = ["macro_f1", "positive_precision", "positive_recall", "positive_f1"]
            for i, (name, color) in enumerate(zip(("GraphSAGE", "Llama + GraphSAGE"), ("#4c78a8", "#e45756"))):
                axes[0].bar(np.arange(4) + (i - 0.5) * 0.35, [current[i][key] for key in fields], width=0.35, label=name, color=color)
            axes[0].set(xticks=np.arange(4), xticklabels=["Macro F1", "Precision", "Recall", "Positive F1"], title="Held-out classification", ylim=(0, 1.05))
            axes[1].plot([0, 1], [0, 1], "--", color="gray")
            axes[1].set(xlabel="False positive rate", ylabel="True positive rate", title="ROC", xlim=(0, 1), ylim=(0, 1.03))
            axes[2].set(xlabel="Recall", ylabel="Precision", title="Precision–recall", xlim=(0, 1), ylim=(0, 1.03))
            for axis in axes:
                axis.legend(fontsize=8)
                axis.grid(alpha=0.2)
            figure.suptitle(f"{day.title()} day — identical held-out transaction IDs")
            figure.savefig(destination / f"comparison_{day}_day.png", dpi=180, bbox_inches="tight")
            figure.savefig(destination / f"comparison_{day}_day.pdf", bbox_inches="tight")
            pdf.savefig(figure, bbox_inches="tight")
            if display_plots:
                from IPython.display import display
                display(figure)
            plt.close(figure)
            changes.append({"day": day, **{f"delta_{key}": current[1][key] - current[0][key] for key in fields + ["roc_auc", "average_precision"]}})
    frame = pd.DataFrame(rows)
    frame.to_csv(destination / "comparison_graphsage_vs_flowshield.csv", index=False)
    pd.DataFrame(changes).to_csv(destination / "comparison_deltas.csv", index=False)
    return frame
