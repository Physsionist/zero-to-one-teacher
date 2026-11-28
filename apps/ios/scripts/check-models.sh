#!/bin/sh
set -eu
ios_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
project_dir=$(CDPATH= cd -- "$ios_dir/../.." && pwd)
check_dir=$(mktemp -d "${TMPDIR:-/tmp}/first-principles-contract.XXXXXX")
trap 'rm -rf "$check_dir"' EXIT HUP INT TERM
cd "$project_dir"
node --import tsx --input-type=module -e '
import { getSample } from "./core/sample.ts";
import { initialProfile } from "./shared/schema.ts";
process.stdout.write(JSON.stringify([getSample("LLM inference", initialProfile()), getSample("Entropy", initialProfile())]));
' > "$check_dir/samples.json"
swiftc -module-cache-path "$check_dir/cache" \
    "$ios_dir/FirstPrinciples/Models.swift" \
    "$ios_dir/FirstPrinciples/APIClient.swift" \
    "$ios_dir/Tests/ModelContractCheck.swift" \
    -o "$check_dir/check"
"$check_dir/check" "$check_dir/samples.json"
