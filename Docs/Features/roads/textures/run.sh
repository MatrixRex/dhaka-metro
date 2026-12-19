#!/usr/bin/env bash
# Usage: ./run.sh <name>   (run from this folder; reads prompts/<name>.txt, writes raw/<name>.jpg|png)
# Asks Gemini through agy for one image and copies it out of agy's brain folder. No permission skipping.
name="$1"
here="$(pwd -W 2>/dev/null || pwd)"
refs="${here%/textures}/refs"
timeout 570 agy --model gemini-4-neon-medium --add-dir "$refs" --log-file "$here/raw/$name.agy.log" --print-timeout 9m --print "$(cat "prompts/$name.txt")" </dev/null >"raw/$name.log" 2>&1
out=$(grep -oE '[A-Za-z]:[^`"*()<> ]*brain[^`"*()<> ]*\.(jpg|jpeg|png|webp)' "raw/$name.log" | tail -1 | sed 's#\\#/#g')
if [ -n "$out" ] && [ -f "$out" ]; then cp "$out" "raw/$name.${out##*.}"; echo "$name: ok"; else echo "$name: FAILED"; tail -5 "raw/$name.log"; grep soft-denying "raw/$name.agy.log" | cut -c1-200; fi
rm -f "raw/$name.agy.log"
