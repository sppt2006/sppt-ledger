from PIL import Image
import os

SRC = r"C:/Users/sppt/WorkBuddy/2026-11-27-18-39-58/prepay-app/icons"
OUT = r"C:/Users/sppt/WorkBuddy/2026-11-27-18-39-58/android-build/app/res"

legacy = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}
adaptive = {"mdpi": 108, "hdpi": 162, "xhdpi": 216, "xxhdpi": 324, "xxxhdpi": 432}

logo = Image.open(os.path.join(SRC, "icon-maskable-512.png")).convert("RGBA")
print("source", logo.size, logo.mode)

for d, px in legacy.items():
    folder = os.path.join(OUT, "mipmap-" + d)
    os.makedirs(folder, exist_ok=True)
    img = logo.resize((px, px), Image.LANCZOS)
    img.save(os.path.join(folder, "ic_launcher.png"))

for d, px in adaptive.items():
    folder = os.path.join(OUT, "mipmap-" + d)
    os.makedirs(folder, exist_ok=True)
    canvas = Image.new("RGBA", (px, px), (0, 0, 0, 0))
    inner = int(px * 0.78)
    art = logo.resize((inner, inner), Image.LANCZOS)
    off = (px - inner) // 2
    canvas.paste(art, (off, off), art)
    canvas.save(os.path.join(folder, "ic_foreground.png"))

os.makedirs(os.path.join(OUT, "mipmap-anydpi-v26"), exist_ok=True)
xml = """<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/icon_bg" />
    <foreground android:drawable="@mipmap/ic_foreground" />
</adaptive-icon>
"""
open(os.path.join(OUT, "mipmap-anydpi-v26", "ic_launcher.xml"), "w", encoding="utf-8").write(xml)

open(os.path.join(OUT, "values", "colors.xml"), "w", encoding="utf-8").write(
    '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n'
    '    <color name="icon_bg">#171C23</color>\n</resources>\n')

print("done")
for root, dirs, files in os.walk(OUT):
    for f in files:
        print(os.path.relpath(os.path.join(root, f), OUT))
