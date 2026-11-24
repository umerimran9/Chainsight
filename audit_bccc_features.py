"""Check receipt parity and replay token formulas against the frozen BCCC inputs."""

import argparse
import csv
from collections import Counter, defaultdict
from decimal import Decimal, InvalidOperation
import json
from pathlib import Path
import re

from bccc_api import AmbiguousBcccHash, DEFAULT_WORKSPACE, DatasetRows
from bccc_features import HASH_PATTERN, build_evidence
from bccc_token_features import TOKEN_FAMILIES, metadata_features, receipt_transfers


RATIOS = {"gas_efficiency", "gas_price_ratio"}
APPROXIMATE_TOKEN_FIELDS = (
    "Uppercase_Ratio", "_Entropy", "_Normalized_Quantity", "_Log_Quantity",
)
TOKEN_CONTEXT = [
    f"{family}_Token{field}" for family in TOKEN_FAMILIES for field in ("Address", "Name", "Symbol")
]


def number(text):
    if text.lower() in {"false", "true"}:
        return Decimal(int(text.lower() == "true"))
    value = Decimal(text)
    if not value.is_finite():
        raise InvalidOperation
    return value


def compare(feature, expected, actual, approximate=False):
    if actual is None or actual == "":
        return "source_missing"
    try:
        original = number(expected)
    except InvalidOperation:
        return "reference_missing"
    try:
        rebuilt = number(str(actual))
    except InvalidOperation:
        return "invalid_source_value"
    if approximate or feature in RATIOS:
        tolerance = max(Decimal("1e-9"), Decimal("1e-8") * abs(original))
        return "matched" if abs(original - rebuilt) <= tolerance else "mismatched"
    return "matched" if original == rebuilt else "mismatched"


def token_contract(row, family):
    value = row[f"{family}_TokenAddress"].lower()
    return value if re.fullmatch(r"0x[0-9a-f]{40}", value) else None


def token_formula_comparisons(row, family, fields):
    prefix = family + "_"
    # ERC-721 quantity is a whole-token count. ERC-20 divisor is a metadata input.
    try:
        divisor = int(row[prefix + "TokenDivisor"]) if family == "erc_20" else 0
    except ValueError:
        divisor = None
    reconstructed = metadata_features(
        row[prefix + "TokenName"], row[prefix + "TokenSymbol"],
        row[prefix + "TokenQuantity"], divisor,
    )
    for field in fields:
        key = field.removeprefix(prefix)
        if field.startswith(prefix) and key in reconstructed:
            actual = reconstructed[key]
            status = compare(field, row[field], actual, approximate=field.endswith(APPROXIMATE_TOKEN_FIELDS))
            yield field, actual, status


def classify_token_link(reference, events, token_family):
    expected_contract = token_contract(reference, token_family)
    if expected_contract is None:
        return "no_bccc_token"
    matching_events = [
        quantity for family, contract, quantity in events
        if family == token_family and contract == expected_contract
    ]
    if not matching_events:
        return "no_matching_receipt_transfer"
    if len(matching_events) != 1:
        return "multiple_matching_transfers"
    return "single_transfer_quantity_" + compare(
        "TokenQuantity", reference[token_family + "_TokenQuantity"], matching_events[0],
    )


def read_rpc_result(path):
    document = json.loads(path.read_text(encoding="utf-8-sig"))
    payload = document.get("payload", document) if isinstance(document, dict) else None
    result = payload.get("result") if isinstance(payload, dict) else None
    if not isinstance(result, dict):
        raise ValueError("RPC response has no result object")
    return result


def sample_token_formulas(path, fields, limit):
    seen = {family: set() for family in TOKEN_FAMILIES}
    totals = defaultdict(Counter)
    with path.open(newline="", encoding="utf-8-sig") as stream:
        for row in csv.DictReader(stream):
            for family, contracts in seen.items():
                if len(contracts) >= limit:
                    continue
                contract = token_contract(row, family)
                if contract is None or contract in contracts:
                    continue
                contracts.add(contract)
                for feature, _, status in token_formula_comparisons(row, family, fields):
                    totals[feature][status] += 1
            if all(len(contracts) >= limit for contracts in seen.values()):
                break
    return {
        "distinct_contracts": {family: len(contracts) for family, contracts in seen.items()},
        "comparison": totals,
    }


def compare_fields(stage, fields, reference, candidates, tx_hash, results, details):
    for field in fields:
        actual = candidates.get(field)
        if field in candidates:
            approximate = (
                field.startswith(("erc_20_", "erc_721_"))
                and field.endswith(APPROXIMATE_TOKEN_FIELDS)
            )
            status = compare(field, reference[field], actual, approximate=approximate)
        else:
            status = "unresolved"
        results[field][status] += 1
        if details is not None:
            details.writerow((tx_hash, stage, field, reference[field], actual, status))


def comparison_report(results, discarded, compared):
    unresolved = [
        field for field, counts in results.items()
        if counts["unresolved"] == compared
    ]
    return {
        "replayed_pairs": compared,
        "unmatched_pairs": sum(discarded.values()),
        "discarded_pair_reasons": discarded,
        "model_inputs": len(results),
        "candidate_inputs": len(results) - len(unresolved),
        "parity_passed_on_sample": compared > 0 and not discarded and all(
            counts["matched"] == compared for counts in results.values()
        ),
        "comparison": results,
        "unresolved_inputs": unresolved,
    }


def check_candidate_csv(path, rows, fields, details):
    compared = 0
    discarded = Counter()
    results = {field: Counter() for field in fields}
    seen = set()
    with path.open(newline="", encoding="utf-8-sig") as stream:
        reader = csv.DictReader(stream, strict=True)
        header = reader.fieldnames or []
        required = {"hash", "block_number"}
        if not required.issubset(header) or len(header) != len(set(header)):
            raise ValueError("Candidate CSV needs unique columns including hash and block_number")
        for row in reader:
            tx_hash = (row["hash"] or "").strip().lower()
            if None in row or any(value is None for value in row.values()) or not re.fullmatch(HASH_PATTERN, tx_hash):
                discarded["invalid_candidate_row"] += 1
                continue
            if tx_hash in seen:
                discarded["duplicate_candidate_hash"] += 1
                continue
            seen.add(tx_hash)
            try:
                match = rows.lookup(tx_hash)
            except AmbiguousBcccHash:
                discarded["ambiguous_bccc_hash"] += 1
                continue
            if match is None:
                discarded["outside_bccc"] += 1
                continue
            block, values = match
            if row["block_number"].strip() != block:
                discarded["bccc_block_mismatch"] += 1
                continue
            compared += 1
            reference = dict(zip(fields, values, strict=True))
            compare_fields("candidate_csv", fields, reference, row, tx_hash, results, details)
    return comparison_report(results, discarded, compared)


def audit(workspace, cache=None, details=None, metadata_sample=0, candidate_csv=None):
    metadata_path = workspace / "RF_hyperparameter_tuning/final_model_metadata.json"
    metadata = json.loads(metadata_path.read_text(encoding="utf-8-sig"))
    fields = metadata["ordered_raw_input_fields"]
    columns = fields if candidate_csv is not None else fields + TOKEN_CONTEXT
    rows = DatasetRows(workspace / "BCCC_cleaned.csv", metadata["data_sha256"], columns)
    if details is not None:
        details.writerow(("hash", "stage", "field", "bccc", "reconstructed", "status"))
    if candidate_csv is not None:
        return check_candidate_csv(candidate_csv, rows, fields, details)
    if cache is None:
        cache = workspace / "feature_verification/cache/raw/1"
    results = {field: Counter() for field in fields}
    formula_results = defaultdict(Counter)
    token_links = {family: Counter() for family in TOKEN_FAMILIES}
    discarded = Counter()
    replayed = 0
    for tx_path in sorted(cache.glob("*/eth_getTransactionByHash.json")):
        tx_hash = tx_path.parent.name
        receipt_path = tx_path.with_name("eth_getTransactionReceipt.json")
        if not receipt_path.is_file():
            discarded["missing_receipt"] += 1
            continue
        if not re.fullmatch(HASH_PATTERN, tx_hash):
            discarded["invalid_cache_hash"] += 1
            continue
        tx_hash = tx_hash.lower()
        try:
            match = rows.lookup(tx_hash)
        except AmbiguousBcccHash:
            discarded["ambiguous_bccc_hash"] += 1
            continue
        if match is None:
            discarded["outside_bccc"] += 1
            continue
        try:
            tx = read_rpc_result(tx_path)
            receipt = read_rpc_result(receipt_path)
            evidence = build_evidence(tx_hash, tx, receipt)
        except (KeyError, TypeError, ValueError):
            discarded["invalid_transaction_or_receipt"] += 1
            continue
        block, values = match
        if int(block) != int(evidence["blockNumber"]):
            discarded["bccc_block_mismatch"] += 1
            continue
        replayed += 1
        reference = dict(zip(columns, values, strict=True))
        compare_fields("receipt", fields, reference, evidence["features"], tx_hash, results, details)
        events = receipt_transfers(receipt)
        for family, counts in token_links.items():
            if any(event_family == family for event_family, _, _ in events):
                counts["receipts_with_transfer_events"] += 1
            link = classify_token_link(reference, events, family)
            counts[link] += 1
            if link == "no_bccc_token":
                continue
            for field, actual, status in token_formula_comparisons(reference, family, fields):
                formula_results[field][status] += 1
                if details is not None:
                    details.writerow((tx_hash, "stored_token_metadata", field, reference[field], actual, status))
    report = comparison_report(results, discarded, replayed)
    report["token_receipt_links"] = token_links
    report["stored_token_formula_comparison"] = formula_results
    if metadata_sample:
        report["distinct_token_formula_sample"] = sample_token_formulas(rows.path, fields, metadata_sample)
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workspace", type=Path, default=DEFAULT_WORKSPACE)
    source = parser.add_mutually_exclusive_group()
    source.add_argument("--cache-dir", type=Path, help="Directory containing one cached transaction/receipt pair per hash.")
    source.add_argument("--candidate-csv", type=Path, help="Check an extractor CSV with hash, block_number, and raw BCCC inputs.")
    parser.add_argument("--details-csv", type=Path, help="Write per-hash comparisons to a new CSV file.")
    parser.add_argument("--metadata-sample", type=int, default=0, help="Replay formulas on up to this many distinct contracts per token family.")
    parser.add_argument("--require-parity", action="store_true", help="Exit with code 1 when any field lacks parity.")
    args = parser.parse_args()
    if args.metadata_sample < 0:
        parser.error("--metadata-sample must be nonnegative")
    if args.metadata_sample and args.candidate_csv is not None:
        parser.error("--metadata-sample applies to receipt audits")
    workspace = args.workspace.resolve()
    options = {
        "cache": args.cache_dir,
        "metadata_sample": args.metadata_sample,
        "candidate_csv": args.candidate_csv,
    }
    if args.details_csv is None:
        report = audit(workspace, **options)
    else:
        with args.details_csv.open("x", newline="", encoding="utf-8") as stream:
            report = audit(workspace, details=csv.writer(stream), **options)
    print(json.dumps(report, indent=2))
    if args.require_parity and not report["parity_passed_on_sample"]:
        raise SystemExit(1)
