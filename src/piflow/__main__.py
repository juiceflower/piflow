"""Module entrypoint for `python -m piflow`."""

from __future__ import annotations

import sys

from piflow.coding.cli import main

if __name__ == "__main__":
    sys.exit(main())
