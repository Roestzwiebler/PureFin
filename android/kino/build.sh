#!/usr/bin/env bash
# PureFin: Linux build script. Build outputs and dependencies live outside the repo.
#   android/kino/build.sh            -> unit tests + signed arm64 release APK
#   KINO_ABIS=arm64-v8a,x86_64 ...   -> universal
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd); ANDROID_DIR=$(dirname "$HERE"); REPO=$(dirname "$ANDROID_DIR")
DEPS=${KINO_DEPS:-$HOME/.cache/purefin-deps}
export KINO_BUILD_DIR=${KINO_BUILD_DIR:-$HOME/.cache/purefin-build}
export KINO_JNILIBS=$DEPS/jniLibs
export JAVA_HOME=${JAVA_HOME:-/usr/lib/jvm/java-21-openjdk}
export ANDROID_HOME=${ANDROID_HOME:-$HOME/Android/Sdk}
SIGN=${KINO_SIGNING:-$HOME/.local/share/purefin-signing}
ABIS=${KINO_ABIS:-arm64-v8a}
BT=$ANDROID_HOME/build-tools/36.0.0
mkdir -p "$DEPS"
# 1. Extract mpv-android runtime (pinned in android/native-runtime.lock.json)
if [ ! -f "$KINO_JNILIBS/arm64-v8a/libmpv.so" ]; then
  url=$(python3 -c "import json,sys;print(json.load(open(sys.argv[1]))['artifact']['url'])" "$ANDROID_DIR/native-runtime.lock.json")
  curl -sSLf -o "$DEPS/mpv.apk" "$url"
fi
python3 -I "$HERE/extract_runtime.py" "$REPO" "$DEPS/mpv.apk" "$KINO_JNILIBS" >/dev/null
# 2. Syntax-check all JavaScript files
for f in "$REPO"/native/*.js "$ANDROID_DIR"/app/src/main/assets/*.js; do
  node --check "$f" || { echo "JS syntax error: $f"; exit 1; }
done
node --test "$ANDROID_DIR"/tests/*.mjs >&2
# 3. Build + unit tests directly in $ANDROID_DIR
cd "$ANDROID_DIR"
bash ./gradlew --no-daemon -q --init-script "$HERE/kino-init.gradle" --project-cache-dir "$KINO_BUILD_DIR/gradle-project" \
  -Pkino.abis="$ABIS" testDebugUnitTest lintDebug assembleRelease
# 4. Sign and verify APK (keystore outside the repo; generated once, never regenerated)
if [ ! -f "$SIGN/purefin-release.jks" ]; then
  echo "Keystore missing: $SIGN/purefin-release.jks"; exit 1
fi
UNSIGNED="$KINO_BUILD_DIR/app/outputs/apk/release/app-release-unsigned.apk"
VER=$(sed -n 's/^val appVersion = "\(.*\)"/\1/p' app/build.gradle.kts)-pf$(sed -n 's/^val kinoRevision = \([0-9]*\)/\1/p' app/build.gradle.kts)
OUT="$KINO_BUILD_DIR/PureFin-$VER-${ABIS//,/+}-$(date +%Y%m%d).apk"
"$BT/zipalign" -f -P 16 4 "$UNSIGNED" "$OUT.tmp"
"$BT/apksigner" sign --ks "$SIGN/purefin-release.jks" --ks-key-alias purefin \
  --ks-pass "file:$SIGN/purefin-release.passwort" --out "$OUT" "$OUT.tmp"
rm -f "$OUT.tmp" "$OUT.idsig"
"$BT/apksigner" verify "$OUT"
echo "$OUT"
