#!/usr/bin/env python3
"""Posterhaven original logo: stacked poster sheets forming a haven arch with a sun.
Drawn from scratch with PIL. Exports PNG sizes, .ico, .icns, hero, logo preview."""
import os, struct
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
S = 1024

def rounded(draw, box, r, **kw):
    draw.rounded_rectangle(box, radius=r, **kw)

def draw_logo(size=S, dark_bg=False):
    img = Image.new("RGBA", (size, size), (0,0,0,0))
    d = ImageDraw.Draw(img)
    u = size / 1024.0
    def X(v): return v*u
    # back sheet (tilted feel via offset, teal)
    rounded(d, [X(300), X(120), X(880), X(880)], X(64), fill=(45,212,191,255))
    # middle sheet (violet)
    rounded(d, [X(210), X(170), X(790), X(920)], X(64), fill=(139,92,246,255))
    # front sheet (warm paper)
    rounded(d, [X(120), X(220), X(700), X(950)], X(64), fill=(255,247,237,255))
    # haven arch cut into front sheet (drawn in deep ink-plum)
    # arch: rectangle + semicircle top
    ax0, ay0, ax1, ay1 = X(235), X(430), X(585), X(950)
    d.pieslice([ax0, ay0-(ax1-ax0)/2, ax1, ay0+(ax1-ax0)/2], 180, 360, fill=(49,32,64,255))
    d.rectangle([ax0, ay0, ax1, ay1], fill=(49,32,64,255))
    # sun inside arch
    cx, cy, r = X(410), X(620), X(105)
    d.ellipse([cx-r, cy-r, cx+r, cy+r], fill=(255,176,66,255))
    # hills inside arch
    d.pieslice([X(235), X(700), X(520), X(1010)], 180, 360, fill=(255,107,74,255))
    d.pieslice([X(380), X(760), X(640), X(1030)], 180, 360, fill=(194,38,120,255))
    # clip hills to arch bottom: repaint paper below sheet edge is fine (sheet ends 950)
    # sparkle top-right of front sheet
    sx, sy, sr = X(640), X(330), X(52)
    d.polygon([(sx,sy-sr),(sx+sr*0.28,sy-sr*0.28),(sx+sr,sy),(sx+sr*0.28,sy+sr*0.28),
               (sx,sy+sr),(sx-sr*0.28,sy+sr*0.28),(sx-sr,sy),(sx-sr*0.28,sy-sr*0.28)], fill=(255,107,74,255))
    return img

def main():
    icons = os.path.join(ROOT, "src-tauri", "icons")
    assets = os.path.join(ROOT, "src", "assets")
    docs = os.path.join(ROOT, "docs", "images")
    for p in (icons, assets, docs): os.makedirs(p, exist_ok=True)
    logo = draw_logo()
    logo.save(os.path.join(assets, "logo.png"))
    for name, size in [("32x32.png",32),("128x128.png",128),("128x128@2x.png",256),
                       ("256x256.png",256),("512x512.png",512),("icon.png",1024)]:
        logo.resize((size,size), Image.LANCZOS).save(os.path.join(icons, name))
    logo.resize((256,256), Image.LANCZOS).save(os.path.join(icons,"icon.ico"),
        sizes=[(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)])
    # .icns: PNG-based entries
    entries = [(b"ic07",128),(b"ic08",256),(b"ic09",512),(b"ic10",1024),(b"ic11",32),(b"ic12",64),(b"ic13",256),(b"ic14",512)]
    body = b""
    import io
    for tag, size in entries:
        buf = io.BytesIO(); logo.resize((size,size), Image.LANCZOS).save(buf, "PNG")
        data = buf.getvalue()
        body += tag + struct.pack(">I", len(data)+8) + data
    with open(os.path.join(icons,"icon.icns"),"wb") as f:
        f.write(b"icns" + struct.pack(">I", len(body)+8) + body)
    # 1:1 hero
    hero = Image.new("RGB", (1200,1200), (23,19,16))
    d = ImageDraw.Draw(hero)
    for i,(col) in enumerate([(255,107,74),(139,92,246),(45,212,191)]):
        d.ellipse([820-i*40, -260-i*30, 1420-i*40, 340-i*30], outline=col, width=3)
    big = logo.resize((560,560), Image.LANCZOS)
    hero.paste(big, (320,150), big)
    try:
        f1 = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 104)
        f2 = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 42)
    except Exception:
        f1 = f2 = ImageFont.load_default()
    d.text((600,780), "Posterhaven", font=f1, fill=(247,239,232), anchor="ma")
    d.text((600,920), "Design anything. Free, no watermark.", font=f2, fill=(184,166,150), anchor="ma")
    hero.save(os.path.join(docs,"hero.png"))
    # logo preview big/small/dark/light
    prev = Image.new("RGB",(1200,700),(255,255,255))
    d = ImageDraw.Draw(prev)
    d.rectangle([0,0,600,700], fill=(23,19,16))
    for bgx in (0,600):
        b = logo.resize((380,380), Image.LANCZOS); prev.paste(b,(bgx+110,60),b)
        for i,size in enumerate((96,48,24)):
            s = logo.resize((size,size), Image.LANCZOS)
            prev.paste(s,(bgx+150+i*130,520),s)
    prev.save(os.path.join(docs,"logo-preview.png"))
    print("icons + hero + preview done")

if __name__ == "__main__":
    main()
