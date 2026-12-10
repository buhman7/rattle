#!/usr/bin/env python3
"""Render og.png (1200x630) from the real sprites. Regenerate with:
       python3 tools/gen_og.py
GitHub Pages serves whatever is committed, so commit og.png.
"""
import json, re, os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
W, H = 1200, 630
OUT = os.path.join(ROOT, 'og.png')

src = open(os.path.join(ROOT, 'assets', 'sprites.js')).read()
PAL  = json.loads(re.search(r'const PALETTE = (\{.*?\});', src, re.S).group(1))
TINT = json.loads(re.search(r'const SPRITE_TINT = (\{.*?\});', src, re.S).group(1))
SPR  = json.loads(re.search(r'const SPRITES = (\{.*?\});', src, re.S).group(1))

img = Image.new('RGB', (W, H), (13, 11, 20))
d = ImageDraw.Draw(img)

def blit(name, x, y, scale, flip=False):
    grid, p = SPR[name], dict(PAL)
    p.update(TINT.get(name, {}))
    w = max(len(r) for r in grid)
    for ry, row in enumerate(grid):
        for rx, ch in enumerate(row):
            if ch == '.' or ch not in p:
                continue
            cx = (w - 1 - rx) if flip else rx
            d.rectangle([x + cx * scale, y + ry * scale,
                         x + cx * scale + scale - 1, y + ry * scale + scale - 1],
                        fill=tuple(p[ch]))

# ---------------------------------------------------------------- background
for yy in range(H):
    t = yy / H
    d.line([(0, yy), (W, yy)],
           fill=(int(26 - 17 * t), int(22 - 15 * t), int(38 - 25 * t)))

# ---------------------------------------------------------------- right: the shaft
SX0, SX1 = 712, 1148          # shaft interior
d.rectangle([0, 0, SX0 - 1, H], fill=(20, 17, 28))     # left panel stays flat
for wx0, wx1 in ((SX0 - 72, SX0), (SX1, SX1 + 72)):    # brick walls flanking it
    d.rectangle([wx0, 0, wx1, H], fill=(30, 26, 40))
    for row in range(0, H, 26):
        off = 26 if (row // 26) % 2 else 0
        for bx in range(wx0 - off, wx1, 52):
            d.rectangle([bx, row, bx + 49, row + 23],
                        fill=(36, 32, 48), outline=(25, 22, 35))

F_TICK = ImageFont.truetype('/usr/share/fonts/google-noto/NotoSansMono-Bold.ttf', 14)
for depth in range(0, 1500, 100):
    yy = 56 + depth // 5
    if yy > H - 26:
        break
    d.rectangle([SX0 + 4, yy, SX0 + 18, yy + 2], fill=(58, 150, 190))
    d.text((SX0 + 26, yy - 8), '%dm' % depth, font=F_TICK, fill=(74, 70, 90))

# ---------------------------------------------------------------- right: the drop
blit('cat', 806, 30, 5)                                      # waiting up top
for gy, gx, s in ((196, 1020, 4), (520, 742, 4), (452, 1040, 4)):
    blit('cheese_gem', gx, gy, s)
blit('rat_run1', 812, 246, 8, flip=True)                     # the fall
for i in range(3):                                           # motion streaks
    d.rectangle([880 + i * 40, 150 - i * 34, 886 + i * 40, 224 - i * 34],
                fill=(52, 47, 68))
blit('crown', 900, 498, 8)                                   # the prize below

# ---------------------------------------------------------------- left: the words
def pixel_text(text, size, path, scale):
    f = ImageFont.truetype(path, size)
    tmp = Image.new('RGBA', (W, size * 3), (0, 0, 0, 0))
    ImageDraw.Draw(tmp).text((6, 4), text, font=f, fill=(255, 255, 255, 255))
    tmp = tmp.crop(tmp.getbbox())
    return tmp.resize((tmp.width * scale, tmp.height * scale), Image.NEAREST)

def stamp(layer, x, y, fill, shadow):
    mask = layer.split()[3]
    img.paste(shadow, (x + 5, y + 5), mask)
    img.paste(fill, (x, y), mask)
    return layer.height

MB, MD = ('/usr/share/fonts/google-noto/NotoSansMono-Black.ttf',
          '/usr/share/fonts/google-noto/NotoSansMono-Bold.ttf')

L = 58
title = pixel_text('RATTLE', 33, MB, 3)
sub   = pixel_text('Seven prompts. 25 seconds each.', 17, MD, 2)
tag   = pixel_text('How deep can you go?', 19, MD, 2)

y = 128
y += stamp(title, L, y, (247, 205, 92), (107, 74, 18)) + 16
y += stamp(sub, L, y, (176, 169, 188), (40, 36, 52)) + 22
y += stamp(tag, L, y, (120, 214, 236), (28, 70, 84)) + 26

d.rectangle([L, y, L + 300, y + 3], fill=(58, 55, 70))
y += 34

# a small shelf of loot under the tagline
for i, (nm, s) in enumerate((('cheese', 5), ('bone', 5), ('crown', 5), ('roach', 5))):
    blit(nm, L + i * 78, y, s)

d.rectangle([L, y + 92, L + 330, y + 94], fill=(40, 37, 52))
d.text((L, y + 104), 'deep = points', font=F_TICK, fill=(96, 92, 112))

# ---------------------------------------------------------------- vignette
vig = Image.new('L', (W, H), 0)
vd = ImageDraw.Draw(vig)
vd.rectangle([0, 0, W, H], fill=235)
vd.rectangle([90, 60, W - 90, H - 60], fill=255)
img = Image.composite(img, Image.new('RGB', (W, H), (7, 6, 12)), vig)

img.save(OUT, optimize=True)
print('wrote %s  %dx%d  %d bytes' % (os.path.relpath(OUT, ROOT), W, H, os.path.getsize(OUT)))
