#!/bin/bash
# Compiles the translated shaders (tools/peak/shaders) for WebGL in the small
# check project and prints the errors.
#   bash tools/peak/scripts/shadercheck.sh [check project dir] [name filter]
# The check project: tools/peak/files-check + ProjectSettings/ProjectVersion.txt.
HERE=$(cd "$(dirname "$0")/.." && pwd)
C=${1:-${PEAK_HOME:-$HOME/.mcweb/peak}/shadercheck}
FILTER=${2:-}
UNITY=${UNITY:-"/c/Program Files/Unity 6000.3.21f1/Editor/Unity.exe"}
mkdir -p "$C/Assets/Shader" "$C/Assets/MCWeb/Shaders"
cp -r "$HERE/files-check/." "$C/"
# Shaders: copied fresh (so a removed one goes away); metas kept.
find "$C/Assets/Shader" -name "*.shader" -delete
for f in "$HERE"/shaders/*${FILTER}*.shader; do [ -e "$f" ] && cp "$f" "$C/Assets/Shader/"; done
for f in "$HERE"/shaders/*.hlsl; do [ -e "$f" ] && cp "$f" "$C/Assets/MCWeb/Shaders/"; done
rm -f "$C/shadercheck.txt"
"$UNITY" -batchmode -quit -nographics -projectPath "$C" -buildTarget WebGL -executeMethod ShaderCheck.Run -logFile "$C/check.log"
echo "unity exit $?"
if [ -f "$C/shadercheck.txt" ]; then cat "$C/shadercheck.txt"; else grep -E "error|Error" "$C/check.log" | head -20; fi
