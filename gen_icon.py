# -*- coding: utf-8 -*-
"""用用户提供的照片生成各尺寸应用图标"""
from PIL import Image, ImageEnhance
import os

BASE = os.path.dirname(os.path.abspath(__file__))
ICON = os.path.join(BASE, "icons")

src = Image.open(os.path.join(ICON, "source.jpg")).convert("RGB")
print("source size:", src.size)

# 轻微增强，缩到小尺寸时更清楚
img = ImageEnhance.Color(src).enhance(1.10)
img = ImageEnhance.Contrast(img).enhance(1.08)
img = ImageEnhance.Sharpness(img).enhance(1.20)


def save_square(size, name):
    img.resize((size, size), Image.LANCZOS).save(os.path.join(ICON, name), optimize=True)
    print("wrote", name, size)


save_square(512, "icon-512.png")
save_square(192, "icon-192.png")
save_square(180, "apple-touch-icon.png")
save_square(32, "favicon-32.png")

# maskable：内容缩到 76%，四周填炭黑，避免被系统圆形裁切时切掉主体
SIZE = 512
PAD = int(SIZE * 0.12)
INNER = SIZE - PAD * 2
canvas = Image.new("RGB", (SIZE, SIZE), (27, 33, 41))
canvas.paste(img.resize((INNER, INNER), Image.LANCZOS), (PAD, PAD))
canvas.save(os.path.join(ICON, "icon-maskable-512.png"), optimize=True)
print("wrote icon-maskable-512.png")

# 预览：桌面图标常见尺寸并排，检查小尺寸是否还能看清
preview = Image.new("RGB", (420, 150), (238, 241, 245))
x = 12
for s in (128, 96, 64, 48, 32):
    preview.paste(img.resize((s, s), Image.LANCZOS), (x, 12))
    x += s + 12
preview.save(os.path.join(BASE, "_icon_preview.png"))
print("preview written")
