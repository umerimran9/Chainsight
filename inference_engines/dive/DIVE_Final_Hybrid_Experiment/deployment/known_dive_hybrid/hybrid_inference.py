#!/usr/bin/env python3
"""Reusable inference service for the frozen known-DIVE hybrid model."""

from __future__ import annotations

import hashlib
import json
import pickle
import sys
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd


WORKSPACE = Path(__file__).resolve().parents[3]
PROJECT = WORKSPACE / "DIVE_Final_Hybrid_Experiment"
PRE_PROJECT = WORKSPACE / "DIVE_Hybrid_PRE"
REGISTRY = PROJECT / "configs" / "final_selection_registry.json"
MANIFEST = PROJECT / "data" / "split_manifest_v3.csv"
SOURCE_MANIFEST = PROJECT / "data" / "source_manifest.csv"
SOURCES = PROJECT / "data" / "cleaned_sources"
PRE_TABLE = PRE_PROJECT / "data" / "pre_joined_deployable.csv"
SCHEMA = PRE_PROJECT / "data" / "pre_feature_schema.json"
EXPECTED_REGISTRY_SHA256 = (
    "872EF3B2D532A23609FCF51720666A87E9C2ACB6A4FEC9DF9FB0B25301CFF9E9"
)


def sha256_bytes(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest().upper()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest().upper()


class KnownDiveHybridScanner:
    """Load the frozen artifacts once and scan verified retained DIVE files."""

    def __init__(self) -> None:
        if sha256_file(REGISTRY) != EXPECTED_REGISTRY_SHA256:
            raise RuntimeError("The frozen selection registry hash has changed")

        self.registry = json.loads(REGISTRY.read_text(encoding="utf-8"))
        if self.registry.get("status") != "frozen_before_first_test_evaluation":
            raise RuntimeError("The model registry is not frozen")

        for name, record in self.registry["files"].items():
            artifact = Path(record["path"])
            if not artifact.is_file():
                raise FileNotFoundError(f"Missing frozen artifact {name}: {artifact}")
            if sha256_file(artifact) != record["sha256"]:
                raise RuntimeError(f"Frozen artifact hash mismatch: {name}")

        schema = json.loads(SCHEMA.read_text(encoding="utf-8"))
        self.labels = list(schema["label_order"])
        self.features = list(schema["feature_order"])
        self.categorical = list(schema["categorical_features"])
        self.numeric = list(schema["numeric_features"])

        split_manifest = pd.read_csv(MANIFEST, low_memory=False)
        source_manifest = pd.read_csv(SOURCE_MANIFEST, low_memory=False)
        self.retained = source_manifest.merge(
            split_manifest[["contractID", "split"] + self.labels],
            on="contractID",
            how="inner",
            suffixes=("_source", ""),
            validate="one_to_one",
        )
        if len(self.retained) != 22113:
            raise RuntimeError("Unexpected retained-contract count")

        self.pre = pd.read_csv(PRE_TABLE, low_memory=False).set_index(
            "contractID", verify_integrity=True
        )

        tfidf_path = Path(self.registry["files"]["tfidf_bundle"]["path"])
        sys.path.insert(0, str(tfidf_path.parent))
        self.tfidf = joblib.load(tfidf_path)

        with Path(self.registry["files"]["lightgbm_bundle"]["path"]).open("rb") as handle:
            self.lightgbm = pickle.load(handle)
        with Path(self.registry["files"]["hybrid_bundle"]["path"]).open("rb") as handle:
            self.hybrid = pickle.load(handle)

        for bundle in (self.tfidf, self.lightgbm, self.hybrid):
            if list(bundle["label_order"]) != self.labels:
                raise RuntimeError("Saved label order mismatch")
        if self.hybrid["tfidf_weight"] != 0.4 or self.hybrid["pre_weight"] != 0.6:
            raise RuntimeError("Unexpected frozen hybrid weights")

    def identify_contract(self, path: Path) -> tuple[int, str]:
        raw = path.read_bytes()
        if not raw:
            raise ValueError("The selected Solidity file is empty")
        raw_hash = sha256_bytes(raw)
        try:
            decoded = raw.decode("utf-8-sig")
        except UnicodeDecodeError as exc:
            raise ValueError("The file is not valid UTF-8 Solidity source") from exc
        decoded_hash = sha256_bytes(decoded.encode("utf-8"))

        if path.stem.isdigit():
            contract_id = int(path.stem)
            rows = self.retained.loc[self.retained["contractID"].eq(contract_id)]
            if len(rows) == 1:
                row = rows.iloc[0]
                valid_hashes = {
                    str(row["source_bytes_sha256"]),
                    str(row["decoded_source_sha256"]),
                    str(row["cleaned_source_sha256"]),
                }
                if raw_hash in valid_hashes or decoded_hash in valid_hashes:
                    return contract_id, "verified numeric filename and SHA-256"
                raise ValueError(
                    f"Filename suggests contractID {contract_id}, but content does not match"
                )

        candidates = self.retained.loc[
            self.retained["source_bytes_sha256"].eq(raw_hash)
            | self.retained["decoded_source_sha256"].isin([raw_hash, decoded_hash])
            | self.retained["cleaned_source_sha256"].isin([raw_hash, decoded_hash])
        ]
        ids = sorted(candidates["contractID"].astype(int).unique().tolist())
        if len(ids) == 1:
            return ids[0], "verified unique SHA-256 match"
        if not ids:
            raise ValueError(
                "File is not an official retained DIVE v3 contract; arbitrary-file "
                "hybrid inference requires a validated 220-feature extractor"
            )
        raise ValueError(
            "File content matches multiple contract IDs; retain the original numeric filename"
        )

    def scan(self, sol_file: str | Path, include_annotations: bool = False) -> dict[str, Any]:
        source_path = Path(sol_file).expanduser().resolve()
        if not source_path.is_file():
            raise FileNotFoundError(source_path)
        if source_path.suffix.lower() != ".sol":
            raise ValueError("Expected a .sol file")

        contract_id, match_method = self.identify_contract(source_path)
        record = self.retained.loc[self.retained["contractID"].eq(contract_id)].iloc[0]

        canonical_source = (SOURCES / f"{contract_id}.sol").read_text(encoding="utf-8")
        x_tfidf = self.tfidf["vectorizer"].transform([canonical_source])
        p_tfidf = np.asarray(
            [model.predict_proba(x_tfidf)[0, 1] for model in self.tfidf["models"]],
            dtype=np.float64,
        )

        raw_pre = self.pre.loc[[contract_id], self.features].copy()
        for feature in self.numeric:
            raw_pre[feature] = pd.to_numeric(
                raw_pre[feature], errors="raise"
            ).astype(np.float32)

        unknown_categories: list[str] = []
        x_lightgbm = raw_pre.copy()
        for feature in self.categorical:
            mapping = self.lightgbm["category_mappings"][feature]
            encoded = x_lightgbm[feature].astype(str).map(mapping).fillna(-1).astype(np.int32)
            if bool((encoded == -1).iloc[0]):
                unknown_categories.append(feature)
            x_lightgbm[feature] = encoded
        x_lightgbm.columns = self.lightgbm["internal_feature_names"]
        p_lightgbm = np.asarray(
            [model.predict_proba(x_lightgbm)[0, 1] for model in self.lightgbm["models"]],
            dtype=np.float64,
        )

        p_hybrid = (
            self.hybrid["tfidf_weight"] * p_tfidf
            + self.hybrid["pre_weight"] * p_lightgbm
        )
        thresholds = np.asarray(self.hybrid["thresholds"], dtype=np.float64)
        predictions = (p_hybrid >= thresholds).astype(np.int8)

        results = []
        for index, label in enumerate(self.labels):
            results.append(
                {
                    "label": label,
                    "tfidf_probability": float(p_tfidf[index]),
                    "lightgbm_probability": float(p_lightgbm[index]),
                    "hybrid_probability": float(p_hybrid[index]),
                    "threshold": float(thresholds[index]),
                    "detected": bool(predictions[index]),
                }
            )

        response: dict[str, Any] = {
            "status": "success",
            "mode": "known_dive_contract",
            "contract_id": int(contract_id),
            "split": str(record["split"]),
            "match_method": match_method,
            "model": "0.4 TF-IDF LR + 0.6 LightGBM PRE",
            "unknown_pre_categories": unknown_categories,
            "potentially_vulnerable": bool(predictions.any()),
            "predictions": results,
            "warning": (
                "Predictions estimate DIVE dataset labels and are not formal verification "
                "or a substitute for a professional security audit."
            ),
        }
        if include_annotations:
            response["dive_annotations_for_evaluation_only"] = {
                label: int(record[label]) for label in self.labels
            }
        return response


def main() -> int:
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--sol-file", required=True, type=Path)
    parser.add_argument(
        "--include-annotations",
        action="store_true",
        help="Include known DIVE labels for demonstration/evaluation only",
    )
    args = parser.parse_args()
    scanner = KnownDiveHybridScanner()
    result = scanner.scan(args.sol_file, include_annotations=args.include_annotations)
    print(json.dumps(result, indent=2))
    print("KNOWN-DIVE HYBRID INFERENCE: PASS")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
