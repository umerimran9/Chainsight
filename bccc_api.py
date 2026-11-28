"""Serve the frozen BCCC Random Forest for hashes present in its source dataset."""

import argparse
import csv
from hashlib import sha256
from hmac import compare_digest
from io import StringIO
import json
import logging
from math import fsum
import os
from pathlib import Path
import re
import sys
from threading import Lock

from fastapi import Depends, FastAPI, Header, HTTPException
import joblib
import numpy as np
import pandas as pd
from pydantic import BaseModel, ConfigDict, Field
import uvicorn

from bccc_features import HASH_PATTERN, build_evidence, quantity


DEFAULT_WORKSPACE = Path(__file__).resolve().parent.parent / "AKHIR"
BUNDLED_ENGINE = Path(__file__).resolve().parent / "inference_engines" / "bccc"
LOGGER = logging.getLogger("uvicorn.error")


class BatchInputError(ValueError):
    pass


def _unique_keys(pairs):
    record = {}
    for key, value in pairs:
        if key in record:
            raise BatchInputError(f"Duplicate JSON field: {key[:100]}.")
        record[key] = value
    return record


def _reject_constant(value):
    raise BatchInputError(f"{value} is not a finite JSON number.")


class JsonBatchQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str = Field(min_length=1, max_length=8_388_608)
    explainRow: int | None = Field(default=None, ge=1, strict=True)


class CsvQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")
    csv: str = Field(min_length=1, max_length=8_388_608)
    explainRow: int | None = Field(default=None, ge=1, strict=True)


class HashQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")
    hash: str = Field(pattern=f"^{HASH_PATTERN}$")


class ScoreQuery(HashQuery):
    explain: bool = False


class EvidenceQuery(HashQuery):
    transaction: dict
    receipt: dict


class LiveScoreQuery(EvidenceQuery):
    blockNumber: int = Field(ge=0, strict=True)
    transactionIndex: int = Field(ge=0, strict=True)


class ReplayQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")
    cursor: int = Field(ge=0, strict=True)


class AmbiguousBcccHash(ValueError):
    pass


class DatasetRows:
    def __init__(self, path, digest, features, replay_period=None):
        self.path = path
        self.features = features
        self.offsets = {}
        self.replay = []
        checksum = sha256()
        replay_start = replay_period["block_min"] if replay_period else 0
        replay_end = replay_period["block_max"] if replay_period else -1

        with path.open("rb") as stream:
            self.signature = self.file_signature(stream)

            def decoded_lines():
                for line in stream:
                    checksum.update(line)
                    yield line.decode("utf-8")

            reader = csv.reader(decoded_lines(), strict=True)
            header = next(reader)
            header[0] = header[0].removeprefix("\ufeff")
            self.hash_column = header.index("hash")
            self.feature_columns = tuple(header.index(feature) for feature in features)
            self.block_column = header.index("block_number")
            if replay_period:
                transaction_column = header.index("index")
            offset = stream.tell()
            for row in reader:
                if len(row) != len(header):
                    raise ValueError("Unexpected BCCC CSV row length")
                tx_hash = row[self.hash_column]
                if re.fullmatch(HASH_PATTERN, tx_hash):
                    key = bytes.fromhex(tx_hash[2:])
                    first = self.offsets.get(key)
                    if first is None:
                        self.offsets[key] = offset
                    elif isinstance(first, list):
                        first.append(offset)
                    else:
                        self.offsets[key] = [first, offset]
                    if replay_period:
                        block = int(row[self.block_column])
                        if replay_start <= block <= replay_end:
                            self.replay.append((block, int(row[transaction_column]), key))
                offset = stream.tell()
            if checksum.hexdigest() != digest or self.file_signature(stream) != self.signature:
                raise ValueError("BCCC cleaned dataset does not match the model metadata")
        if replay_period and len(self.replay) != replay_period["rows"]:
            raise ValueError("BCCC replay row count differs from the frozen evaluation split")
        self.replay.sort()

    @staticmethod
    def file_signature(stream):
        stat = os.fstat(stream.fileno())
        return (stat.st_dev, stat.st_ino, stat.st_size, stat.st_mtime_ns)

    def lookup(self, tx_hash):
        offsets = self.offsets.get(bytes.fromhex(tx_hash[2:]))
        if offsets is None:
            return None
        if isinstance(offsets, int):
            offsets = [offsets]
        candidates = set()
        with self.path.open("rb") as stream:
            if self.file_signature(stream) != self.signature:
                raise RuntimeError("BCCC dataset changed; restart the scoring service")
            for offset in offsets:
                stream.seek(offset)
                # Read a complete CSV record even if an input field spans lines.
                row = next(csv.reader((line.decode("utf-8") for line in stream), strict=True))
                if row[self.hash_column].lower() != tx_hash:
                    raise RuntimeError("BCCC lookup returned a different hash")
                candidates.add((row[self.block_column], tuple(row[col] for col in self.feature_columns)))
            if self.file_signature(stream) != self.signature:
                raise RuntimeError("BCCC dataset changed during lookup")
        if len(candidates) != 1:
            raise AmbiguousBcccHash("Conflicting BCCC features for the same hash")
        return candidates.pop()


class BcccModel:
    def __init__(self, workspace, model_root=None):
        import shap

        model_root = model_root or (BUNDLED_ENGINE if BUNDLED_ENGINE.is_dir() else workspace)
        model_dir = model_root / "RF_hyperparameter_tuning"
        metadata = json.loads((model_dir / "final_model_metadata.json").read_text(encoding="utf-8-sig"))
        module = model_root / "bccc_preprocessing.py"
        artifact = model_dir / "final_rf_pipeline.joblib"
        for path, key in ((module, "module_sha256"), (artifact, "artifact_sha256")):
            if sha256(path.read_bytes()).hexdigest() != metadata[key]:
                raise ValueError(f"BCCC integrity check failed for {path.name}")
        sys.path.insert(0, str(model_root))
        try:
            bundle = joblib.load(artifact)
        finally:
            sys.path.pop(0)
        self.features = bundle["ordered_raw_input_fields"]
        self.retained_features = bundle["retained_feature_order"]
        self.threshold = float(bundle["threshold"])
        self.preprocessor = bundle["preprocessor"]
        self.preprocessor_lock = Lock()
        self.model = bundle["model"]
        self.model.n_jobs = 1
        self.positive_class = list(self.model.classes_).index(1)
        if self.features != metadata["ordered_raw_input_fields"] or self.threshold != metadata["threshold"]:
            raise ValueError("BCCC model schema or threshold disagrees with its metadata")
        if self.retained_features != metadata["retained_feature_order"] or len(self.retained_features) != self.model.n_features_in_:
            raise ValueError("BCCC retained feature order disagrees with its metadata or model")
        self.explainer = shap.TreeExplainer(self.model, feature_perturbation="tree_path_dependent")
        self.explainer_lock = Lock()
        self.rows = DatasetRows(
            workspace / "BCCC_cleaned.csv", metadata["data_sha256"], self.features,
            replay_period=metadata["evaluation_period"],
        )

    def explain(self, inputs, score):
        with self.explainer_lock:
            effects = self.explainer.shap_values(inputs)
            baseline = float(self.explainer.expected_value[self.positive_class])
        contributions = effects[0, :, self.positive_class]
        if not np.isfinite(contributions).all() or not np.isclose(
            baseline + fsum(contributions), score, rtol=0, atol=1e-8,
        ):
            raise RuntimeError("TreeSHAP contributions do not reproduce the BCCC score")
        ranked = np.argsort(-np.abs(contributions), kind="stable")
        top = [int(index) for index in ranked[:6] if contributions[index] != 0]
        return {
            "method": "tree_shap",
            "baseline": baseline,
            "drivers": [{
                "feature": self.retained_features[index],
                "modelValue": float(inputs[0, index]),
                "contribution": float(contributions[index]),
            } for index in top],
            "otherImpact": fsum(contributions[index] for index in ranked if index not in top),
        }

    def predict_frame(self, frame):
        with self.preprocessor_lock:
            values = np.asarray(self.preprocessor.transform(frame), dtype=np.float64)
        if not np.isfinite(values).all() or (np.abs(values) > np.finfo(np.float32).max).any():
            raise ValueError("BCCC preprocessor returned invalid values")
        inputs = np.ascontiguousarray(values, dtype=np.float32)
        if ((values != 0) & (inputs == 0)).any():
            raise ValueError("BCCC model inputs underflowed")
        scores = self.model.predict_proba(inputs)[:, self.positive_class]
        if not np.isfinite(scores).all() or ((scores < 0) | (scores > 1)).any():
            raise RuntimeError("BCCC model returned an invalid score")
        return inputs, scores

    def score(self, tx_hash, explain=False):
        match = self.rows.lookup(tx_hash)
        if match is None:
            return None
        block, row = match
        frame = pd.DataFrame([row], columns=self.features, index=[tx_hash])
        inputs, scores = self.predict_frame(frame)
        score = float(scores[0])
        result = {
            "hash": tx_hash,
            "source": "bccc_dataset",
            "blockNumber": block,
            "score": score,
            "threshold": self.threshold,
            "alert": score >= self.threshold,
            "featureCount": len(self.features),
        }
        if explain:
            result["explanation"] = self.explain(inputs, score)
        return result


    def score_csv(self, text, explain_row=None):
        reader = csv.reader(StringIO(text.lstrip("\ufeff"), newline=""), strict=True)
        header = [cell.strip() for cell in next(reader, [])]
        if not header or any(not name for name in header) or len(set(header)) != len(header):
            raise BatchInputError("Use a nonempty header with unique column names.")
        missing = [field for field in self.features if field not in header]
        if missing:
            raise BatchInputError("Missing BCCC feature columns: " + ", ".join(missing) + ". Download the template.")
        def records():
            number = 0
            for record in reader:
                if not record:
                    continue
                number += 1
                if len(record) != len(header):
                    raise BatchInputError(f"Data row {number}: expected {len(header)} columns, found {len(record)}.")
                yield dict(zip(header, record))

        return self.score_records(records(), explain_row, "bccc_csv")

    def score_json(self, text, explain_row=None):
        try:
            data = json.loads(text.lstrip("\ufeff"), parse_int=str, parse_float=str,
                              parse_constant=_reject_constant, object_pairs_hook=_unique_keys)
        except json.JSONDecodeError as error:
            raise BatchInputError(f"Invalid JSON at line {error.lineno}, column {error.colno}: {error.msg}.") from error
        except RecursionError as error:
            raise BatchInputError("JSON nesting is too deep for a transaction record.") from error
        if isinstance(data, dict):
            data = [data]
        if not isinstance(data, list):
            raise BatchInputError("Use one transaction object or an array of transaction objects.")

        def records():
            for number, item in enumerate(data, 1):
                if not isinstance(item, dict):
                    raise BatchInputError(f"Data row {number}: expected a transaction object.")
                missing = [key for key in self.features if key not in item]
                if missing:
                    raise BatchInputError(f"Data row {number}: missing BCCC features: " + ", ".join(missing))
                yield item

        return self.score_records(records(), explain_row, "bccc_json")

    def score_records(self, items, explain_row, source):
        from bccc_preprocessing import BINARY, RAW_LOG_SOURCE, numeric_parse

        records, hashes = [], []
        for number, item in enumerate(items, 1):
            if number > 5000:
                raise BatchInputError("A batch can contain up to 5,000 transactions.")
            tx_hash = item.get("hash")
            if tx_hash is None:
                tx_hash = ""
            if not isinstance(tx_hash, str):
                raise BatchInputError(f"Data row {number}: invalid transaction hash.")
            tx_hash = tx_hash.strip().lower()
            if tx_hash and not re.fullmatch(HASH_PATTERN, tx_hash):
                raise BatchInputError(f"Data row {number}: invalid transaction hash.")
            row = []
            for field in self.features:
                raw = item[field]
                if isinstance(raw, bool):
                    raw = "true" if raw else "false"
                if not isinstance(raw, str):
                    raise BatchInputError(f"Data row {number}, {field}: enter a finite BCCC feature value.")
                raw = raw.strip()
                row.append(raw)
                status, value = numeric_parse(raw, field)
                if status != "finite":
                    raise BatchInputError(f"Data row {number}, {field}: enter a finite BCCC feature value.")
                if field in BINARY and value not in (0, 1):
                    raise BatchInputError(f"Data row {number}, {field}: use 0 or 1 (or true/false).")
                if field == RAW_LOG_SOURCE and value < 0:
                    raise BatchInputError(f"Data row {number}, {field}: amount must be nonnegative.")
            records.append(row)
            hashes.append(tx_hash or None)
        if not records:
            raise BatchInputError("Include at least one transaction in the batch.")
        if explain_row is not None and explain_row > len(records):
            raise BatchInputError("The selected row is outside this file.")
        frame = pd.DataFrame(records, columns=self.features, index=range(1, len(records) + 1))
        if explain_row is not None:
            frame = frame.loc[[explain_row]]
        results = []
        for start in range(0, len(frame), 256):
            chunk = frame.iloc[start:start + 256]
            try:
                inputs, scores = self.predict_frame(chunk)
            except (ValueError, OverflowError, ArithmeticError) as error:
                raise BatchInputError(f"Data rows {chunk.index[0]}–{chunk.index[-1]} contain values outside the model's numeric range.") from error
            for i, number in enumerate(chunk.index):
                score = float(scores[i])
                entry = {"row": int(number), "hash": hashes[number - 1], "score": score, "alert": score >= self.threshold}
                if explain_row is not None:
                    entry["explanation"] = self.explain(inputs[i:i + 1], score)
                results.append(entry)
        return {"source": source, "threshold": self.threshold, "featureCount": len(self.features), "rows": results}

    def replay_position(self, cursor):
        total = len(self.rows.replay)
        if cursor >= total:
            return {"total": total, "entry": None}
        block, transaction_index, key = self.rows.replay[cursor]
        return {
            "total": total,
            "entry": {
                "hash": "0x" + key.hex(),
                "position": {"blockNumber": block, "transactionIndex": transaction_index},
            },
        }

    def replay_at(self, cursor):
        result = self.replay_position(cursor)
        total, entry = result["total"], result["entry"]
        if entry is None:
            return {"total": total, "nextCursor": total, "row": None}
        row = self.score(entry["hash"])
        if row is None or int(row["blockNumber"]) != entry["position"]["blockNumber"]:
            raise RuntimeError("BCCC replay index does not match its scored row")
        return {
            "total": total,
            "nextCursor": cursor + 1,
            "row": {**row, "sequence": cursor + 1, "transactionIndex": entry["position"]["transactionIndex"]},
        }


def create_app(model, api_key=None):
    app = FastAPI(title="Chainsight BCCC inference", docs_url=None, redoc_url=None, openapi_url=None)

    def authorize(authorization: str | None = Header(default=None)):
        if api_key and not compare_digest((authorization or "").encode(), f"Bearer {api_key}".encode()):
            raise HTTPException(401, "Invalid BCCC API credentials.")

    @app.post("/score/bccc", dependencies=[Depends(authorize)])
    def score(request: ScoreQuery):
        try:
            result = model.score(request.hash.lower(), explain=request.explain)
        except AmbiguousBcccHash:
            raise HTTPException(409, {"code": "ambiguous_bccc"}) from None
        except Exception:
            LOGGER.exception("BCCC inference failed")
            raise HTTPException(503, {"code": "bccc_unavailable"}) from None
        if result is None:
            raise HTTPException(404, {"code": "outside_bccc"})
        return result

    @app.post("/score/bccc/csv", dependencies=[Depends(authorize)])
    def score_csv(request: CsvQuery):
        try:
            return model.score_csv(request.csv, request.explainRow)
        except (BatchInputError, csv.Error) as error:
            raise HTTPException(422, {"code": "invalid_bccc_csv", "message": str(error)}) from None
        except Exception:
            LOGGER.exception("BCCC CSV inference failed")
            raise HTTPException(503, {"code": "bccc_unavailable"}) from None

    @app.post("/score/bccc/json", dependencies=[Depends(authorize)])
    def score_json(request: JsonBatchQuery):
        try:
            return model.score_json(request.text, request.explainRow)
        except BatchInputError as error:
            raise HTTPException(422, {"code": "invalid_bccc_json", "message": str(error)}) from None
        except Exception:
            LOGGER.exception("BCCC JSON inference failed")
            raise HTTPException(503, {"code": "bccc_unavailable"}) from None

    @app.post("/replay/bccc/position", dependencies=[Depends(authorize)])
    def replay_position(request: ReplayQuery):
        return model.replay_position(request.cursor)

    @app.post("/replay/bccc", dependencies=[Depends(authorize)])
    def replay(request: ReplayQuery):
        try:
            return model.replay_at(request.cursor)
        except Exception:
            LOGGER.exception("BCCC replay inference failed")
            raise HTTPException(503, {"code": "bccc_unavailable"}) from None

    def verified_evidence(request: EvidenceQuery):
        try:
            evidence = build_evidence(request.hash.lower(), request.transaction, request.receipt)
        except (KeyError, ValueError):
            raise HTTPException(422, {"code": "invalid_receipt_pair"}) from None
        evidence["modelFeatureCount"] = len(model.features)
        return evidence

    @app.post("/features/bccc", dependencies=[Depends(authorize)])
    def features(request: EvidenceQuery):
        return verified_evidence(request)

    @app.post("/score/bccc/live", dependencies=[Depends(authorize)])
    def score_live(request: LiveScoreQuery):
        evidence = verified_evidence(request)
        if (
            int(evidence["blockNumber"]) != request.blockNumber
            or quantity(request.transaction["transactionIndex"]) != request.transactionIndex
        ):
            raise HTTPException(422, {"code": "invalid_receipt_pair"})
        try:
            score = model.score(evidence["hash"], explain=True)
        except AmbiguousBcccHash:
            return {"status": "unscored", "reason": "ambiguous_bccc", "evidence": evidence}
        except Exception:
            LOGGER.exception("BCCC live assessment failed")
            raise HTTPException(503, {"code": "bccc_unavailable"}) from None
        if score is None:
            return {"status": "unscored", "reason": "outside_bccc", "evidence": evidence}
        if score["blockNumber"] != evidence["blockNumber"]:
            return {"status": "unscored", "reason": "bccc_block_mismatch", "evidence": evidence}
        return {"status": "scored", "score": score, "evidence": evidence}

    return app


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workspace", type=Path, default=DEFAULT_WORKSPACE, help="Folder containing BCCC_cleaned.csv")
    parser.add_argument("--model-root", type=Path, help="Override the bundled BCCC model and preprocessor")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8767)
    args = parser.parse_args()
    api_key = os.getenv("BCCC_API_KEY")
    if args.host not in ("127.0.0.1", "localhost", "::1") and not api_key:
        parser.error("Set BCCC_API_KEY before binding to a non-loopback address.")
    model = BcccModel(args.workspace.resolve(), args.model_root.resolve() if args.model_root else None)
    print(f"BCCC initialized with {len(model.rows.offsets):,} transaction hashes.", flush=True)
    uvicorn.run(create_app(model, api_key), host=args.host, port=args.port, access_log=False)


if __name__ == "__main__":
    main()
