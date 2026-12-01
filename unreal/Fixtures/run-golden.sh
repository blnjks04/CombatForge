#!/usr/bin/env bash
# Runs every golden scenario of unreal/Fixtures/feel_showcase through the CombatForge plugin's headless runner and
# writes <name>.cftrace.jsonl next to <name>.cfscenario.json, then the per-tick presentation of every move
# (presentation.cfpresent.jsonl, compared with buildFeelTimeline by src/test/ue5Presentation.test.ts), then the damage test
# (-DamageTest against damage.cfdamage.json), the geometry test (-GeometryTest against geometry.cfgeomtest.json) and the
# montage test (-MontageTest); those three write nothing. See README.md here.
#
#   bash unreal/Fixtures/run-golden.sh "<UE folder, e.g. C:/Program Files/Epic Games/UE_5.7>" "<.uproject with the plugin>"
set -euo pipefail
UE_DIR="${1:?UE folder}"
UPROJECT="${2:?project .uproject (with Plugins/CombatForge, built)}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DIR="$HERE/feel_showcase"
CMD="$UE_DIR/Engine/Binaries/Win64/UnrealEditor-Cmd.exe"
[ -x "$CMD" ] || CMD="$UE_DIR/Engine/Binaries/Linux/UnrealEditor-Cmd"
[ -f "$DIR/CombatForgeData.cfue" ] || { echo "missing $DIR/CombatForgeData.cfue: run the vitest generator first"; exit 1; }

status=0
for scen in "$DIR"/*.cfscenario.json; do
  name="$(basename "$scen" .cfscenario.json)"
  out="$DIR/$name.cftrace.jsonl"
  log="$(mktemp)"
  if "$CMD" "$UPROJECT" -run=CombatForgeScenario "-Data=$DIR/CombatForgeData.cfue" "-Scenario=$scen" "-Out=$out" -InWorld \
      -unattended -nullrhi -nosplash -nopause -nosound -stdout -FullStdOutLogOutput > "$log" 2>&1; then
    echo "ok   $name: $(grep -o 'CF_RESULT .*' "$log" | head -1)"
  else
    echo "FAIL $name"; tail -30 "$log"; status=1
  fi
  rm -f "$log"
done
present="$DIR/presentation.cfpresent.jsonl"
log="$(mktemp)"
if "$CMD" "$UPROJECT" -run=CombatForgeScenario "-Data=$DIR/CombatForgeData.cfue" "-Present=$present" \
    -unattended -nullrhi -nosplash -nopause -nosound -stdout -FullStdOutLogOutput > "$log" 2>&1; then
  echo "ok   presentation: $(grep -o 'CF_RESULT .*' "$log" | head -1)"
else
  echo "FAIL presentation"; tail -30 "$log"; status=1
fi
rm -f "$log"
# damage: what the victims' attributes lose == the studio (damage.cfdamage.json, src/features/exporters/ueDamage.ts)
log="$(mktemp)"
if "$CMD" "$UPROJECT" -run=CombatForgeScenario "-Data=$DIR/CombatForgeData.cfue" "-DamageTest=$DIR/damage.cfdamage.json" \
    -unattended -nullrhi -nosplash -nopause -nosound -stdout -FullStdOutLogOutput > "$log" 2>&1; then
  echo "ok   damage test: $(grep -o '"report":"[0-9]* checks, [0-9]* failed' "$log" | head -1)"
else
  echo "FAIL damage test"; grep -E "FAIL|Error" "$log" | head -30; status=1
fi
rm -f "$log"
# geometry: contacts and both roots per tick for the pinned placement conventions == the studio (geometry.cfgeomtest.json,
# src/features/exporters/ueGeometry.ts; it embeds its own data), headless and replayed in a transient world
log="$(mktemp)"
if "$CMD" "$UPROJECT" -run=CombatForgeScenario "-GeometryTest=$DIR/geometry.cfgeomtest.json"     -unattended -nullrhi -nosplash -nopause -nosound -stdout -FullStdOutLogOutput > "$log" 2>&1; then
  echo "ok   geometry test: $(grep -o '"report":"[0-9]* checks, [0-9]* failed' "$log" | head -1)"
else
  echo "FAIL geometry test"; grep -E "FAIL|Error" "$log" | head -30; status=1
fi
rm -f "$log"
# montage path on engine content (SkeletalCube): Python stamping, montage clock, presentation, guard, import, hot reload
log="$(mktemp)"
if "$CMD" "$UPROJECT" -run=CombatForgeScenario "-Data=$DIR/CombatForgeData.cfue" -MontageTest \
    -unattended -nullrhi -nosplash -nopause -nosound -stdout -FullStdOutLogOutput > "$log" 2>&1; then
  echo "ok   montage test: $(grep -o '"report":"[0-9]* checks, [0-9]* failed' "$log" | head -1)"
else
  echo "FAIL montage test"; grep -E "FAIL|Error" "$log" | head -30; status=1
fi
rm -f "$log"
exit $status
