"""Strict local JSON helpers shared by evidence readers and portable checks."""

import json
from pathlib import Path


def strict_object(values):
    obj = {}
    for k, v in values:
        if k in obj:
            raise ValueError(f"Duplicate JSON field {k[:45]}")
        obj[k] = v
    return obj


def invalid_float(value):
    raise ValueError("Invalid JSON number")


def read_json(path):
    with Path(path).open(encoding="utf-8") as f:
        return json.load(f, object_pairs_hook=strict_object, parse_constant=invalid_float)


def require(ok, reason):
    if not ok:
        raise ValueError(reason)
