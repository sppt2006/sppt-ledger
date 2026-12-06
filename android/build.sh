#!/usr/bin/env bash
# 打安卓安装包。依赖 JDK 17 与 Android SDK（build-tools 34、platforms/android-34）。
#   JDK_HOME          指向 JDK 目录
#   ANDROID_SDK_ROOT  指向 Android SDK 目录
# 两者都不设时，回退到本机开发时的相对位置 ../jdk、../sdk。
set -e

ROOT="$(cd "$(dirname "$0")" && pwd)"
JDK="${JDK_HOME:-$ROOT/../jdk/jdk-17.0.21.1+2}"
SDK="${ANDROID_SDK_ROOT:-$ROOT/../sdk}"
BT="$SDK/build-tools/34.0.0"
PLATFORM="$SDK/platforms/android-34/android.jar"
APP="$ROOT/app"
OUT="$ROOT/build"
JAVA="$JDK/bin/java.exe"
[ -x "$JAVA" ] || JAVA="$JDK/bin/java"

rm -rf "$OUT"
mkdir -p "$OUT/gen" "$OUT/classes" "$OUT/dex"

echo "[1/6] aapt2 compile"
"$BT/aapt2" compile --dir "$APP/res" -o "$OUT/res.zip"

echo "[2/6] aapt2 link"
"$BT/aapt2" link \
  -o "$OUT/base.apk" \
  -I "$PLATFORM" \
  --manifest "$APP/AndroidManifest.xml" \
  -R "$OUT/res.zip" \
  --java "$OUT/gen" \
  --auto-add-overlay \
  --min-sdk-version 23 \
  --target-sdk-version 34

echo "[3/6] javac"
"$JDK/bin/javac" -encoding UTF-8 -source 1.8 -target 1.8 \
  -bootclasspath "$PLATFORM" \
  -d "$OUT/classes" \
  "$APP/src/cn/sppt/ledger/MainActivity.java" \
  "$OUT/gen/cn/sppt/ledger/R.java"

echo "[4/6] d8"
find "$OUT/classes" -name "*.class" > "$OUT/classes.txt"
"$JAVA" -cp "$BT/lib/d8.jar" com.android.tools.r8.D8 \
  --lib "$PLATFORM" --min-api 23 --release \
  --output "$OUT/dex" \
  $(cat "$OUT/classes.txt" | tr '\n' ' ')

echo "[5/6] package"
python "$ROOT/pack.py" "$OUT/base.apk" "$OUT/dex/classes.dex" "$OUT/unsigned.apk"
"$BT/zipalign" -f 4 "$OUT/unsigned.apk" "$OUT/aligned.apk"

echo "[6/6] sign"
KS="$ROOT/keystore/sppt.jks"
if [ ! -f "$KS" ]; then
  echo "缺少签名文件：$KS" >&2
  echo "第一次打包请先生成（口令自定，之后每次都用同一个）：" >&2
  echo "  keytool -genkeypair -keystore \"$KS\" -alias sppt -keyalg RSA -keysize 2048 -validity 10000" >&2
  exit 1
fi
"$JAVA" -jar "$BT/lib/apksigner.jar" sign \
  --ks "$KS" --ks-key-alias sppt \
  --out "$OUT/sppt-jizhang.apk" "$OUT/aligned.apk"

echo "--- verify"
"$JAVA" -jar "$BT/lib/apksigner.jar" verify --print-certs "$OUT/sppt-jizhang.apk" | head -3
ls -lh "$OUT/sppt-jizhang.apk"
