#!/usr/bin/env bash
# Generates every prompt that has no image in raw/ yet, one at a time. Run from this folder.
for f in prompts/*.txt; do
  n="$(basename "$f" .txt)"
  ls "raw/$n".{jpg,jpeg,png,webp} >/dev/null 2>&1 && continue
  ./run.sh "$n" || true
done
