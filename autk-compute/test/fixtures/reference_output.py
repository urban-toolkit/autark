"""Write numerical fixtures or compare them in memory with the checked-in JSON."""

import argparse
import json
import math
from pathlib import Path


def compare(expected, actual, path):
    if isinstance(expected, dict) and isinstance(actual, dict) and expected.keys() == actual.keys():
        for key in expected:
            compare(expected[key], actual[key], f"{path}.{key}")
    elif isinstance(expected, list) and isinstance(actual, list) and len(expected) == len(actual):
        for i, (left, right) in enumerate(zip(expected, actual)):
            compare(left, right, f"{path}[{i}]")
    elif isinstance(expected, float) and isinstance(actual, float):
        # Parallel reductions can differ in the last few digits across machines.
        if not math.isclose(expected, actual, rel_tol=1e-12, abs_tol=1e-12):
            raise ValueError(f"{path}: expected {expected}, generated {actual}")
    elif type(expected) is not type(actual) or expected != actual:
        raise ValueError(f"{path}: reference structure or value changed")


def output(script, data, indent=None):
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true", help="Compare without writing the fixture")
    args = parser.parse_args()
    path = Path(script).with_suffix(".json")
    text = json.dumps(data, default=lambda a: a.tolist(), allow_nan=False, indent=indent) + "\n"
    if args.check:
        compare(json.loads(path.read_text()), json.loads(text), path.name)
        print(f"{path.name} verified")
    else:
        path.write_text(text)
