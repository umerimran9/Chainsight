"""Serve the frozen DIVE hybrid for Solidity files verified against DIVE."""

import argparse
from hmac import compare_digest
import importlib.util
import logging
import os
from pathlib import Path, PureWindowsPath
import re
from tempfile import TemporaryDirectory
from threading import Lock

from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, ConfigDict, Field, field_validator
import uvicorn


DEFAULT_WORKSPACE = Path(__file__).resolve().parent.parent / "ZENODO-FYP-SC"
BUNDLED_ENGINE = Path(__file__).resolve().parent / "inference_engines" / "dive"
LEGACY_WORKSPACE = PureWindowsPath(r"D:\ZENODO-FYP-SC")
SCANNER_PATH = Path("DIVE_Final_Hybrid_Experiment/deployment/known_dive_hybrid/hybrid_inference.py")
LOGGER = logging.getLogger("uvicorn.error")


class ContractQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")
    code: str = Field(min_length=1, max_length=200_000)
    filename: str | None = Field(default=None, max_length=255)

    @field_validator("code")
    @classmethod
    def require_source(cls, value):
        if not value.strip():
            raise ValueError("Solidity source is empty")
        return value


def load_scanner(workspace: Path):
    engine = BUNDLED_ENGINE if (BUNDLED_ENGINE / SCANNER_PATH).is_file() else workspace
    scanner_file = engine / SCANNER_PATH
    if not scanner_file.is_file():
        raise FileNotFoundError(f"Frozen DIVE scanner is missing: {scanner_file}")
    spec = importlib.util.spec_from_file_location("dive_frozen_inference", scanner_file)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Cannot load DIVE scanner: {scanner_file}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)

    # The frozen engine locates its models beside its source. Large lookup files
    # and canonical Solidity sources are supplied by the DIVE data workspace.
    project = workspace / "DIVE_Final_Hybrid_Experiment"
    module.SOURCE_MANIFEST = project / "data" / "source_manifest.csv"
    module.SOURCES = project / "data" / "cleaned_sources"
    module.PRE_TABLE = workspace / "DIVE_Hybrid_PRE" / "data" / "pre_joined_deployable.csv"
    module.SCHEMA = workspace / "DIVE_Hybrid_PRE" / "data" / "pre_feature_schema.json"

    def resolve_artifact(value):
        legacy = PureWindowsPath(value)
        if legacy.is_relative_to(LEGACY_WORKSPACE):
            return engine.joinpath(*legacy.relative_to(LEGACY_WORKSPACE).parts)
        return Path(value)

    # The frozen scanner uses Path() for registry entries during initialization.
    # Remap the old root only during load so its original hash checks still run.
    module.Path = resolve_artifact
    try:
        return module.KnownDiveHybridScanner()
    finally:
        module.Path = Path


def create_app(scanner, api_key=None):
    app = FastAPI(title="Chainsight DIVE hybrid inference", docs_url=None, redoc_url=None, openapi_url=None)
    lock = Lock()

    def authorize(authorization: str | None = Header(default=None)):
        if api_key and not compare_digest((authorization or "").encode(), f"Bearer {api_key}".encode()):
            raise HTTPException(401, "Invalid DIVE API credentials.")

    @app.post("/score/contract", dependencies=[Depends(authorize)])
    def score(request: ContractQuery):
        # Preserve numeric filenames for the frozen scanner's duplicate-source disambiguation.
        filename = request.filename if re.fullmatch(r"[0-9]{1,15}\.sol", request.filename or "", re.I) else "submitted.sol"
        lf = request.code.replace("\r\n", "\n").replace("\r", "\n")
        # Browser text areas can normalize line endings. Every candidate must still pass the frozen SHA-256 check.
        candidates = dict.fromkeys((request.code, lf, lf.replace("\n", "\r\n")))
        with TemporaryDirectory(prefix="chainsight-dive-") as directory:
            source_path = Path(directory) / filename
            ambiguous = False
            for source in candidates:
                try:
                    source_path.write_bytes(source.encode("utf-8"))
                except UnicodeEncodeError:
                    raise HTTPException(422, {"code": "invalid_source"}) from None
                try:
                    scanner.identify_contract(source_path)
                except ValueError as error:
                    ambiguous |= "matches multiple contract IDs" in str(error)
                    continue
                try:
                    with lock:
                        return scanner.scan(source_path)
                except Exception:
                    LOGGER.exception("DIVE scanner failed")
                    raise HTTPException(503, {"code": "dive_unavailable"}) from None
        if ambiguous:
            raise HTTPException(409, {"code": "ambiguous_dive"})
        raise HTTPException(404, {"code": "outside_dive"})

    return app


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workspace", type=Path, default=DEFAULT_WORKSPACE)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8766)
    args = parser.parse_args()
    api_key = os.getenv("DIVE_API_KEY")
    if args.host not in ("127.0.0.1", "localhost", "::1") and not api_key:
        parser.error("Set DIVE_API_KEY before binding to a non-loopback address.")
    scanner = load_scanner(args.workspace.resolve())
    uvicorn.run(create_app(scanner, api_key), host=args.host, port=args.port, access_log=False)


if __name__ == "__main__":
    main()
