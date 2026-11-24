"""Reconstruct candidate BCCC inputs from an Ethereum transaction and receipt."""

from decimal import Decimal, localcontext
import re


HASH_PATTERN = r"0x[0-9a-fA-F]{64}"


def quantity(value):
    if not isinstance(value, str) or not re.fullmatch(r"0x[0-9a-fA-F]{1,64}", value):
        raise ValueError("Invalid Ethereum quantity")
    return int(value, 16)


def address(value):
    if not isinstance(value, str) or not re.fullmatch(r"0x[0-9a-fA-F]{40}", value):
        raise ValueError("Invalid Ethereum address")
    return value.lower()


def build_evidence(tx_hash, tx, receipt):
    block_hash = tx.get("blockHash")
    if (
        str(tx.get("hash")).lower() != tx_hash
        or str(receipt.get("transactionHash")).lower() != tx_hash
        or not isinstance(block_hash, str)
        or not re.fullmatch(HASH_PATTERN, block_hash)
        or block_hash.lower() != str(receipt.get("blockHash")).lower()
        or quantity(tx.get("blockNumber")) != quantity(receipt.get("blockNumber"))
        or quantity(tx.get("transactionIndex")) != quantity(receipt.get("transactionIndex"))
        or (tx.get("chainId") is not None and quantity(tx["chainId"]) != 1)
    ):
        raise ValueError("Transaction and receipt identities do not match")

    sender = address(tx.get("from"))
    recipient = address(tx["to"]) if tx["to"] is not None else None
    gas_used = quantity(receipt.get("gasUsed"))
    cumulative_gas = quantity(receipt.get("cumulativeGasUsed"))
    effective_price = quantity(receipt.get("effectiveGasPrice"))
    tx_price = quantity(tx.get("gasPrice"))
    bloom = receipt.get("logsBloom")
    logs = receipt.get("logs")
    if not isinstance(bloom, str) or not re.fullmatch(r"0x[0-9a-fA-F]{512}", bloom):
        raise ValueError("Invalid receipt log bloom")
    if not isinstance(logs, list) or any(
        not isinstance(log, dict) or not isinstance(log.get("topics"), list)
        or any(not isinstance(topic, str) or not re.fullmatch(HASH_PATTERN, topic) for topic in log["topics"])
        for log in logs
    ):
        raise ValueError("Invalid receipt logs")

    with localcontext() as context:
        context.prec = 80
        gas_efficiency = str(Decimal(cumulative_gas) / gas_used) if gas_used else None
        gas_price_ratio = str(Decimal(effective_price) / tx_price) if tx_price else None

    return {
        "hash": tx_hash,
        "blockNumber": str(quantity(tx["blockNumber"])),
        "from": sender,
        "to": recipient,
        "logCount": len(logs),
        "features": {
            "length_to": str(len(recipient)) if recipient else None,
            "gas_used": str(gas_used),
            "gas_efficiency": gas_efficiency,
            "value": str(quantity(tx.get("value"))),
            "total_gas_cost": str(gas_used * effective_price),
            "event_activity_flag": "1" if int(bloom, 16) else "0",
            "effective_gas_price": str(effective_price),
            "cumulative_gas_used": str(cumulative_gas),
            "is_same_address": "1" if sender == recipient else "0",
            "gas_price_ratio": gas_price_ratio,
            "length_log": str(sum(len(log["topics"]) for log in logs)),
        },
    }
