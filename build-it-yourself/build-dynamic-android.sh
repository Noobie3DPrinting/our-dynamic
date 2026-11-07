#!/bin/bash
# Builds and signs the Our Dynamic Android app.   KS_PASS=… ./build-dynamic-android.sh <project-dir> <out.apk>
set -e
P=$(cd "$1" && pwd); OUTAPK=$(readlink -f "$2"); HERE=$(cd "$(dirname "$0")" && pwd)
JAR=${ANDROID_JAR:-$HERE/dl/android-34.jar}; BT=/usr/lib/android-sdk/build-tools/debian
KEYSTORE=${KEYSTORE:-$HERE/keys/our-dynamic.keystore}; : "${KS_PASS:?Set KS_PASS}"
[ -f "$KEYSTORE" ] || keytool -genkeypair -keystore "$KEYSTORE" -alias release -keyalg RSA -keysize 3072 -validity 36500 -storepass "$KS_PASS" -keypass "$KS_PASS" -dname "CN=Our Dynamic, O=Self-hosted" 2>&1 | grep -v JAVA_TOOL_OPTIONS || true
B=$(mktemp -d); mkdir -p "$B/gen" "$B/obj"
aapt package -f -m -J "$B/gen" -M "$P/AndroidManifest.xml" -S "$P/res" -I "$JAR"
javac -nowarn -Xlint:-options -source 8 -target 8 -bootclasspath "$JAR" -classpath "$JAR" -d "$B/obj" $(find "$P/src" "$B/gen" -name '*.java') 2>&1 | grep -v "JAVA_TOOL_OPTIONS\|^Note:" || true
[ -n "$(find "$B/obj" -name 'MainActivity.class')" ]
$BT/dx --dex --min-sdk-version=24 --output="$B/classes.dex" "$B/obj"
aapt package -f -M "$P/AndroidManifest.xml" -S "$P/res" -A "$P/assets" -I "$JAR" -F "$B/unsigned.apk"
(cd "$B" && aapt add -f unsigned.apk classes.dex >/dev/null)
zipalign -f -p 4 "$B/unsigned.apk" "$B/aligned.apk"
KS_PASS="$KS_PASS" apksigner sign --ks "$KEYSTORE" --ks-key-alias release --ks-pass env:KS_PASS --key-pass env:KS_PASS --min-sdk-version 24 --out "$OUTAPK" "$B/aligned.apk"
apksigner verify --min-sdk-version 24 "$OUTAPK" && echo "Built $OUTAPK ($(stat -c%s "$OUTAPK") bytes)"; rm -rf "$B"
