"""Serve Chainsight's AML requests using the existing FlowShield Bybit workspace."""

import argparse
from collections import defaultdict
from functools import lru_cache
from hmac import compare_digest
from html import unescape
import json
import logging
from math import isfinite
import os
from pathlib import Path
import sys
from threading import Lock
from typing import Literal

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator
import uvicorn


DAYS = ("first", "second", "third")
DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"
DEFAULT_GEMINI_FALLBACK = "gemini-3.1-flash-lite"
DEFAULT_WORKSPACE = Path(__file__).resolve().parent.parent / "Bybit_EC"
BUNDLED_ENGINE = Path(__file__).resolve().parent / "inference_engines" / "bybit"
DEFAULT_CODE = (
    BUNDLED_ENGINE
    if (BUNDLED_ENGINE / "bybit_inference.py").is_file()
    else DEFAULT_WORKSPACE / "Flowshield_ICDM/FlowShield_ETH/P4_SARs_generation"
)
LOGGER = logging.getLogger("uvicorn.error")


class Query(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    query: str = Field(pattern=r"^0x[0-9a-f]{64}$")

    @field_validator("query", mode="before")
    @classmethod
    def normalize(cls, value):
        return value.strip().lower() if isinstance(value, str) else value


class TransferQuery(Query):
    day: Literal["first", "second", "third"]
    edge_id: str = Field(pattern=r"^[0-9]{1,15}$")


def sankey_data(evidence, asset_key, connected_sankey):
    groups = defaultdict(list)
    for row in evidence["transactions"]:
        try:
            amount = float(row.get("value", "nan"))
        except ValueError:
            continue
        if isfinite(amount) and amount > 0 and row.get("from") and row.get("to"):
            groups[asset_key(row)].append((row, amount))

    flows = []
    for asset, links in sorted(groups.items()):
        figure = connected_sankey(links, asset, evidence)
        trace = figure.data[0]
        flows.append({
            "asset": asset,
            "mode": figure.layout.meta["flow_mode"],
            "nodes": [{"label": unescape(label), "name": unescape(name), "color": color}
                      for label, name, color in zip(trace.node.label, trace.node.customdata, trace.node.color, strict=True)],
            "links": [{"source": source, "target": target, "value": value, "color": color,
                       "id": row["evidence_id"], "amount": row["value"]}
                      for source, target, value, color, (row, _) in zip(
                          trace.link.source, trace.link.target, trace.link.value, trace.link.color, links, strict=True)],
        })
    return flows


def evidence_row(row, asset_key):
    def field(key):
        value = str(row.get(key, "")).strip()
        return value if value.lower() not in ("", "unknown", "nan", "none", "null", "n/a") else None

    kind = row.get("transaction_type")
    asset = asset_key(row)
    bridge = None
    if kind == "cross_chain":
        bridge = {"chain": field("cross_to_blockchain"), "asset": field("cross_asset"),
                  "recipient": field("cross_to_true")}
    swap = None
    if kind == "token_swap":
        counterpart = {"asset": field("swap_token_symbol") or field("swap_token_name"),
                       "amount": field("swap_amount"), "contract": field("swap_token_address")}
        if any(counterpart.values()):
            swap = counterpart
    return {
        "id": row["evidence_id"], "hash": row["hash"],
        "from": row.get("from", ""), "to": row.get("to", ""),
        "amount": row.get("value", ""), "asset": asset, "timestamp": float(row["timeStamp"]),
        "relations": row["relations"], "depth": row["depth"], "chain": "Ethereum",
        "asset_symbol": asset.rsplit(" [", 1)[0],
        "bridge_destination": bridge, "swap_counterpart": swap,
    }


def create_app(engine, days, report_root, gemini_model=None, api_key=None, *, gemini_fallback_model=DEFAULT_GEMINI_FALLBACK):
    from inference_engines.bybit.investigation_reports import (
        asset_key, collect_evidence, connected_sankey, gemini_problem, report_analysis, semantic_lookup,
    )

    app = FastAPI(title="Chainsight Bybit inference", docs_url=None, redoc_url=None, openapi_url=None)
    inference_lock = Lock()
    gemini_lock = Lock()
    gemini_ready = bool(gemini_model and (os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY")))

    def authorize(authorization: str | None = Header(default=None)):
        if api_key and not compare_digest((authorization or "").encode(), f"Bearer {api_key}".encode()):
            raise HTTPException(401, "Invalid Bybit API credentials.")

    def predict(query, selected_days):
        try:
            with inference_lock:
                return engine.predict(query, days=selected_days, test_only=True)
        except Exception as error:
            if type(error) is LookupError:
                raise HTTPException(404, {"code": "outside_coverage"}) from None
            LOGGER.exception("Bybit classifier failed")
            raise HTTPException(503, "Bybit model or prepared features are unavailable.") from None

    @lru_cache(maxsize=32)
    def evidence_for(query, day, edge_id):
        if day not in days:
            raise HTTPException(404, {"code": "outside_coverage"})
        predictions = predict(query, (day,))
        prediction = next((row for row in predictions if row["edge_id"] == edge_id), None)
        if prediction is None:
            raise HTTPException(404, {"code": "outside_coverage"})
        try:
            seed = semantic_lookup(engine.root, day, {edge_id})[edge_id]
            evidence = collect_evidence(engine.root, day, seed, prediction)
        except Exception:
            LOGGER.exception("Bybit evidence lookup failed")
            raise HTTPException(503, "Bybit evidence is unavailable for this transfer.") from None
        evidence["source_chain"] = "Ethereum"
        evidence["prediction"].update({field: prediction[field] for field in (
            "origin", "model_family", "weights_sha256", "features_sha256",
        )})
        return evidence

    @app.post("/score/aml", dependencies=[Depends(authorize)])
    def score(request: Query):
        return {"predictions": predict(request.query, days), "gemini_available": gemini_ready}

    @app.post("/score/aml/evidence", dependencies=[Depends(authorize)])
    def evidence(request: TransferQuery):
        result = evidence_for(request.query, request.day, request.edge_id)
        rows = result["transactions"]
        focused_rows = [row for row in rows if {"seed", "upstream", "downstream"}.intersection(row["relations"])]
        focused_flows = None
        if len(focused_rows) < len(rows):
            focused_evidence = {**result, "transactions": focused_rows}
            focused_flows = sankey_data(focused_evidence, asset_key, connected_sankey) or None
        return {
            "rows": [evidence_row(row, asset_key) for row in rows],
            "missing_context": len(result["coverage"]["missing_files"]),
            "truncated": bool(result["coverage"]["truncated"] or result["coverage"]["narrative_truncated"]),
            "limitations": result["limitations"],
            "flows": sankey_data(result, asset_key, connected_sankey),
            "focused_flows": focused_flows,
        }

    @app.post("/score/aml/report", dependencies=[Depends(authorize)])
    def report(request: TransferQuery):
        if not gemini_ready:
            raise HTTPException(503, {"code": "gemini_unconfigured"})
        result = evidence_for(request.query, request.day, request.edge_id)
        directory = report_root / request.day / request.edge_id
        if not gemini_lock.acquire(blocking=False):
            raise HTTPException(503, {"code": "gemini_busy"})
        try:
            # Semantic enrichment may insert keys in a different order after a restart.
            stable_evidence = json.loads(json.dumps(result, sort_keys=True, allow_nan=False))
            analysis, provenance = report_analysis(
                stable_evidence, directory, "gemini", gemini_model, fallback_model=gemini_fallback_model,
            )
        except Exception as error:
            status, code = gemini_problem(error)
            LOGGER.warning("Gemini report failed: %s (%s)", type(error).__name__, code)
            raise HTTPException(status, {"code": code}) from None
        finally:
            gemini_lock.release()
        return {"analysis": analysis, "model": provenance["model"]}

    return app


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--code-root", type=Path, default=DEFAULT_CODE)
    parser.add_argument("--dataset-root", type=Path, default=DEFAULT_WORKSPACE / "Bybit_EC")
    parser.add_argument("--fusion-root", type=Path, action="append")
    parser.add_argument("--days", choices=DAYS, nargs="+", default=DAYS)
    parser.add_argument("--gemini-model", help="An available Gemini model ID for the optional report")
    parser.add_argument("--gemini-fallback-model", help="Backup Gemini model ID for reports")
    parser.add_argument("--report-root", type=Path, help="Directory for cached investigation reports")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    source = args.code_root.resolve()
    if not (source / "bybit_inference.py").is_file():
        parser.error("Use --code-root to point to the Bybit P4_SARs_generation folder.")
    dataset = args.dataset_root.resolve()
    if not (dataset / "semantic_awareness").is_dir():
        parser.error("Use --dataset-root to point to the Bybit data folder containing semantic_awareness.")

    load_dotenv(dataset.parent / ".env")
    api_key = os.getenv("BYBIT_API_KEY")
    if args.host not in ("127.0.0.1", "localhost", "::1") and not api_key:
        parser.error("Set BYBIT_API_KEY before binding to a non-loopback address.")
    sys.path.insert(0, str(source))
    from bybit_inference import BybitInference

    # The bundled weights pair with the prepared GraphSAGE features in the data folder.
    fusion_roots = args.fusion_root or [dataset / "FlowShield_GraphSAGE"]
    bundled_weights = source / "FlowShield_GraphSAGE"
    if args.fusion_root is None and bundled_weights.is_dir():
        fusion_roots.insert(0, bundled_weights)
    days = tuple(dict.fromkeys(args.days))
    engine = BybitInference(dataset, fusion_roots, dataset / "Inference_cache")
    app = create_app(
        engine, days, args.report_root or dataset / "Chainsight_reports",
        args.gemini_model or os.getenv("GEMINI_MODEL") or DEFAULT_GEMINI_MODEL, api_key,
        gemini_fallback_model=args.gemini_fallback_model or os.getenv("GEMINI_FALLBACK_MODEL") or DEFAULT_GEMINI_FALLBACK,
    )
    uvicorn.run(app, host=args.host, port=args.port, access_log=False)


if __name__ == "__main__":
    main()
