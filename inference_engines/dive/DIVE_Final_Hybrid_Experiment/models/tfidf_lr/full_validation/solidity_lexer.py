#!/usr/bin/env python3
"""Deterministic, dependency-free Solidity comment removal and tokenization."""

from __future__ import annotations

import re


TOKEN_RE = re.compile(
    r"(?:"
    r"[A-Za-z_$][A-Za-z0-9_$]*|"
    r"0[xX][0-9a-fA-F]+|"
    r"\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|"
    r'"(?:\\.|[^"\\])*"|'
    r"'(?:\\.|[^'\\])*'|"
    r">>=|<<=|\*\*|=>|==|!=|<=|>=|&&|\|\||\+\+|--|"
    r"\+=|-=|\*=|/=|%=|&=|\|=|\^=|<<|>>|"
    r"[^\s]"
    r")",
    re.DOTALL,
)


def remove_comments(source: str) -> str:
    """Replace comment characters with spaces while preserving strings and newlines."""
    output: list[str] = []
    index = 0
    state = "code"
    quote = ""
    while index < len(source):
        current = source[index]
        following = source[index + 1] if index + 1 < len(source) else ""
        if state == "code":
            if current in {'"', "'"}:
                state, quote = "string", current
                output.append(current)
                index += 1
            elif current == "/" and following == "/":
                state = "line_comment"
                output.extend((" ", " "))
                index += 2
            elif current == "/" and following == "*":
                state = "block_comment"
                output.extend((" ", " "))
                index += 2
            else:
                output.append(current)
                index += 1
        elif state == "string":
            output.append(current)
            index += 1
            if current == "\\" and index < len(source):
                output.append(source[index])
                index += 1
            elif current == quote:
                state = "code"
        elif state == "line_comment":
            if current in "\r\n":
                output.append(current)
                state = "code"
            else:
                output.append(" ")
            index += 1
        else:
            if current == "*" and following == "/":
                output.extend((" ", " "))
                index += 2
                state = "code"
            else:
                output.append(current if current in "\r\n" else " ")
                index += 1
    cleaned = "".join(output)
    if len(cleaned) != len(source):
        raise RuntimeError("Comment removal changed source character length")
    return cleaned


def solidity_tokens(cleaned_source: str) -> list[str]:
    """Return ordered Solidity lexical tokens without lowercasing."""
    return TOKEN_RE.findall(cleaned_source)

