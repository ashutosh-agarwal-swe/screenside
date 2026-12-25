#!/usr/bin/env python3
"""Copies what visitors are served, and nothing else, into a folder:  python3 source/tools/collect_site.py _site"""
import pathlib, shutil, sys

root = pathlib.Path(__file__).resolve().parents[2]
out = pathlib.Path(sys.argv[1]).resolve()
if out.exists():
    sys.exit(f"{out} already exists")
skip = {".git", ".github", "source", "node_modules", out.name}
shutil.copytree(root, out, ignore=lambda d, names: [n for n in names if pathlib.Path(d) == root and n in skip])
print(f"{sum(1 for p in out.rglob('*') if p.is_file())} files in {out}")
