"""Decode receipt transfers and replay BCCC token feature formulas for the parity audit."""

from collections import Counter
from decimal import Decimal, InvalidOperation, localcontext
import math
import re

from bccc_features import address


TOKEN_FAMILIES = ("erc_20", "erc_721")
TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"
WORD = r"0x[0-9a-fA-F]{64}"
INDEXED_ADDRESS = r"0x0{24}[0-9a-fA-F]{40}"


def receipt_transfers(receipt):
    """Return events with ERC-20 or ERC-721 Transfer shapes."""
    transfers = []
    for log in receipt["logs"]:
        topics = log["topics"]
        if len(topics) not in (3, 4) or topics[0].lower() != TRANSFER_TOPIC:
            continue
        if log.get("removed") is True or not all(re.fullmatch(INDEXED_ADDRESS, topic) for topic in topics[1:3]):
            continue
        try:
            contract = address(log.get("address"))
        except ValueError:
            continue
        data = log.get("data")
        if len(topics) == 3 and isinstance(data, str) and re.fullmatch(WORD, data):
            family, quantity = "erc_20", int(data, 16)
        elif len(topics) == 4 and data == "0x" and re.fullmatch(WORD, topics[3]):
            # The value in topic 3 is the token ID. The event transfers one NFT.
            family, quantity = "erc_721", 1
        else:
            continue
        transfers.append((family, contract, quantity))
    return transfers


def entropy(text):
    frequencies = [count / len(text) for count in Counter(text).values()]
    return -sum(probability * math.log2(probability) for probability in frequencies)


def metadata_features(name, symbol, raw_quantity, decimals):
    """Candidate formulas for supplied token metadata, independent of token selection."""
    result = {}
    for label, text in (("Name", name), ("Symbol", symbol)):
        if not text or text == "0":
            continue
        alnum_text = text.replace(" ", "") if label == "Name" else text
        result.update({
            f"{label}_Length": len(text),
            f"{label}_Has_Special": int(not alnum_text.isalnum()),
            f"{label}_Is_Alnum": int(alnum_text.isalnum()),
            f"{label}_Has_Digit": int(any(c.isdigit() for c in text)),
            f"{label}_All_Same_Char": int(len(set(text)) == 1),
            f"Unique_Chars_{label}": len(set(text)),
            f"{label}_Lowercase_Count": sum(c.islower() for c in text),
            f"{label}_Num_Uppercase": sum(c.isupper() for c in text),
            f"{label}_Entropy": entropy(text),
        })
    if name and name != "0":
        result.update({
            "Name_Uppercase_Ratio": result["Name_Num_Uppercase"] / len(name),
            "Name_Contains_Token": int("token" in name.lower()),
            "Name_Starts_With_The": int(name.lower().startswith("the")),
            "Name_Num_Words": len(name.split()),
        })
    if symbol and symbol != "0":
        result.update({
            "Symbol_Is_Uppercase": int(symbol.isupper()),
            "Symbol_Contains_XYZ": int(any(c in symbol.lower() for c in "xyz")),
            "Symbol_Starts_With_X": int(symbol.lower().startswith("x")),
            "Symbol_End_Is_Digit": int(symbol[-1].isdigit()),
        })
    if name and symbol and "0" not in (name, symbol):
        result["Symbol_Same_As_Name"] = int(symbol.lower() == name.lower())

    if decimals is not None and 0 <= decimals <= 255:
        result["Is_Zero_Divisor"] = int(decimals == 0)
        result["Decimals_Above_10"] = int(decimals > 10)
    else:
        decimals = None
    try:
        amount = Decimal(raw_quantity)
    except InvalidOperation:
        return result
    if not amount.is_finite() or amount < 0:
        return result
    with localcontext() as context:
        context.prec = 80
        result["Quantity_Is_Int"] = int(amount == amount.to_integral_value())
        result["Log_Quantity"] = amount.log10() if amount else 0
        if decimals is not None:
            normalized = amount.scaleb(-decimals)
            result["Normalized_Quantity"] = normalized
            result["Log_Normalized_Quantity"] = normalized.log10() if normalized else 0
    return result
