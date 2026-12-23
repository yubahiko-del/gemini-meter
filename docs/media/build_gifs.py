#!/usr/bin/env python3
"""Gemini電力メーター 紹介GIF 3本を生成する。

PaperBridge方式: 1160x720（ステージ640 + キャプション帯80）、
静止UI＋演出カーソル（eased移動、1つだけ）、ffmpeg palette GIF。
実画面録画の代わりに現行UIをPILで描画する。
"""
import math, subprocess, shutil
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageFilter

ROOT = Path(__file__).resolve().parent
FRAMES = ROOT / "frames"
W, H, STAGE = 1160, 720, 640
FPS = 12
REG = "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"
BOLD = "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc"
_fonts = {}
def F(size, bold=False):
    k = (size, bold)
    if k not in _fonts:
        _fonts[k] = ImageFont.truetype(BOLD if bold else REG, size)
    return _fonts[k]

# palette (current design: white base, green badge)
BG = (243, 246, 244); INK = (29, 42, 32); SUB = (85, 102, 90)
GREEN = (31, 110, 70); GREEN_D = (24, 88, 56); LEAF = (47, 125, 79)
LEAF_SOFT = (227, 241, 230); LINE = (205, 220, 210); WHITE = (255, 255, 255)
AMBER = (240, 179, 90); YEL = (255, 212, 59); BAND = (20, 42, 30)

def clamp(v, a=0.0, b=1.0): return max(a, min(b, v))
def ease(u): u = clamp(u); return 1 - (1 - u) ** 3
def ease_io(u): u = clamp(u); return u * u * (3 - 2 * u)
def lerp(a, b, u): return a + (b - a) * u
def rr(d, box, r, **kw): d.rounded_rectangle(box, radius=r, **kw)
def text(d, xy, s, size=20, bold=False, fill=INK, anchor="la"):
    d.text(xy, s, font=F(size, bold), fill=fill, anchor=anchor)
def tw(d, s, size=20, bold=False): return d.textlength(s, font=F(size, bold))

def caption(img, s, sub=""):
    d = ImageDraw.Draw(img)
    d.rectangle([0, STAGE, W, H], fill=BAND)
    d.ellipse([36, STAGE + 30, 48, STAGE + 42], fill=(124, 203, 147))
    text(d, (64, STAGE + 40), s, 27, True, WHITE, "lm")
    if sub:
        text(d, (W - 36, STAGE + 40), sub, 19, False, (170, 200, 180), "rm")

def leaf(d, cx, cy, s=18, rot=0.0, fill=WHITE, vein=None):
    """葉＋稲妻ロゴを簡易描画。rot はラジアン。"""
    pts = []
    for i in range(25):
        a = i / 24 * 2 * math.pi
        # leaf shape: pointed ellipse
        r = s * (0.55 + 0.45 * math.cos(a)) * 0.72
        x = math.cos(a) * s * 0.62
        y = math.sin(a) * r * 0.8 - x * 0.35
        xr = x * math.cos(rot) - y * math.sin(rot)
        yr = x * math.sin(rot) + y * math.cos(rot)
        pts.append((cx + xr, cy + yr))
    d.polygon(pts, outline=fill, width=max(2, s // 7))
    # bolt
    b = [(-0.08, -0.42), (0.22, -0.42), (0.02, -0.02), (0.24, -0.02),
         (-0.14, 0.46), (-0.02, 0.08), (-0.24, 0.08)]
    bp = []
    for x, y in b:
        x, y = x * s, y * s
        bp.append((cx + x * math.cos(rot) - y * math.sin(rot),
                   cy + x * math.sin(rot) + y * math.cos(rot)))
    d.polygon(bp, fill=vein or fill)

def bulb(d, cx, cy, s=18, glow=0.0, shake=0.0, t=0.0):
    cx += math.sin(t * 90) * shake; cy += math.cos(t * 113) * shake * 0.7
    if glow > 0:
        for r, a in [(s * 1.35, 40), (s * 1.08, 70)]:
            d.ellipse([cx - r, cy - r, cx + r, cy + r],
                      fill=(255, 230, 150) if a > 50 else (255, 243, 200))
    d.ellipse([cx - s * 0.62, cy - s * 0.72, cx + s * 0.62, cy + s * 0.5],
              outline=(255, 255, 255), width=3,
              fill=(255, 224, 130) if glow > 0.3 else None)
    # filament zigzag
    pts = [(cx - s * 0.3, cy + s * 0.28), (cx - s * 0.15, cy - s * 0.12),
           (cx, cy + s * 0.16), (cx + s * 0.15, cy - s * 0.12),
           (cx + s * 0.3, cy + s * 0.28)]
    d.line(pts, fill=(255, 170, 40), width=3, joint="curve")
    d.rectangle([cx - s * 0.26, cy + s * 0.52, cx + s * 0.26, cy + s * 0.78],
                fill=(220, 228, 222))
    for i in range(3):
        y = cy + s * (0.56 + i * 0.08)
        d.line([cx - s * 0.26, y, cx + s * 0.26, y], fill=SUB, width=1)

def badge(d, x, y, mult="23", total="約37 Wh・6回", mode="leaf", t=0.0,
          scale=1.0, leaf_dx=0.0, leaf_dy=0.0, leaf_rot=0.0, leaf_alpha=1.0):
    """右上バッジ。x,y は左上。戻り値 (w,h)"""
    w, h = int(300 * scale), int(64 * scale)
    rr(d, [x, y, x + w, y + h], h // 2, fill=GREEN)
    cx, cy = x + 38 * scale + leaf_dx, y + h / 2 + leaf_dy
    if mode == "bulb":
        glow = 0.55 + 0.45 * math.sin(t * 22) ** 2
        if math.sin(t * 3.1) > 0.92: glow = 1.0
        bulb(d, cx, cy, 20 * scale, glow=glow, shake=1.4, t=t)
    elif leaf_alpha > 0.02:
        col = tuple(int(lerp(GREEN[i], WHITE[i], leaf_alpha)) for i in range(3))
        leaf(d, cx, cy, 19 * scale, rot=leaf_rot, fill=col, vein=col)
    text(d, (x + 72 * scale, y + 20 * scale), "軽い質問の", int(19 * scale), False, WHITE, "lm")
    text(d, (x + 72 * scale + tw(d, "軽い質問の", int(19 * scale)) + 8, y + 19 * scale),
         mult, int(34 * scale), True, WHITE, "lm")
    mx = x + 72 * scale + tw(d, "軽い質問の", int(19 * scale)) + 14 + tw(d, mult, int(34 * scale), True)
    text(d, (mx, y + 21 * scale), "倍", int(19 * scale), False, WHITE, "lm")
    text(d, (x + 72 * scale, y + 46 * scale), f"今日 {total}", int(17 * scale), False,
         (205, 235, 215), "lm")
    return w, h

def cursor(d, x, y, click=0.0):
    if click > 0:
        r = 8 + click * 22
        d.ellipse([x - r, y - r, x + r, y + r], outline=(47, 125, 79), width=3)
    pts = [(x, y), (x, y + 26), (x + 7, y + 20), (x + 11, y + 30),
           (x + 15, y + 28), (x + 11, y + 18), (x + 19, y + 18)]
    d.polygon(pts, fill=WHITE, outline=INK, width=2)

def browser(d, url="gemini.google.com", x=60, y=36, w=1040, h=568):
    rr(d, [x, y, x + w, y + h], 18, fill=WHITE, outline=LINE, width=2)
    d.rounded_rectangle([x, y, x + w, y + 52], radius=18, fill=(232, 238, 234))
    d.rectangle([x, y + 34, x + w, y + 52], fill=(232, 238, 234))
    for i, c in enumerate([(240, 120, 110), (245, 200, 100), (120, 200, 140)]):
        d.ellipse([x + 20 + i * 28, y + 18, x + 36 + i * 28, y + 34], fill=c)
    rr(d, [x + 120, y + 10, x + w - 120, y + 42], 16, fill=WHITE)
    text(d, (x + w / 2, y + 26), url, 17, False, SUB, "mm")
    return x, y + 52, w, h - 52

def chat_base(d, bx, by, bw, bh, question=None, answer_lines=0, typing=0.0):
    # sidebar
    d.rectangle([bx, by, bx + 210, by + bh], fill=(247, 249, 247))
    d.line([bx + 210, by, bx + 210, by + bh], fill=LINE, width=1)
    text(d, (bx + 28, by + 34), "Gemini", 24, True, INK, "lm")
    for i, s in enumerate(["新しいチャット", "最近のチャット", "設定"]):
        text(d, (bx + 28, by + 92 + i * 44), s, 17, False, SUB, "lm")
    mx = bx + 250
    text(d, (mx, by + 36), "Neon 高", 20, True, INK, "lm")
    text(d, (mx + tw(d, "Neon 高", 20, True) + 10, by + 36), "v", 18, False, SUB, "lm")
    if question:
        q = question[:max(1, int(len(question) * clamp(typing)))] if typing < 1 else question
        qw = tw(d, q, 19) + 36
        rr(d, [bx + bw - 40 - qw, by + 78, bx + bw - 40, by + 128], 24, fill=(238, 244, 240))
        text(d, (bx + bw - 40 - qw / 2, by + 103), q, 19, False, INK, "mm")
    for i in range(answer_lines):
        wln = [620, 700, 560, 680, 430][i % 5]
        rr(d, [mx, by + 168 + i * 40, mx + wln, by + 190 + i * 40], 11, fill=(233, 240, 235))
    # input
    rr(d, [mx, by + bh - 78, bx + bw - 40, by + bh - 22], 28, fill=WHITE, outline=LINE, width=2)
    text(d, (mx + 26, by + bh - 50), "Gemini に相談", 18, False, SUB, "lm")
    d.ellipse([bx + bw - 96, by + bh - 70, bx + bw - 52, by + bh - 30], fill=GREEN)
    text(d, (bx + bw - 74, by + bh - 50), "↑", 22, True, WHITE, "mm")
    return mx

def panel(d, x, y, prog=1.0):
    w, h = 400, 470
    y = y - (1 - ease(prog)) * 24
    rr(d, [x, y, x + w, y + h], 22, fill=WHITE, outline=LINE, width=2)
    text(d, (x + 28, y + 36), "電力メーター", 20, True, SUB, "lm")
    text(d, (x + 28, y + 84), "Neon 高：軽い質問の約23倍", 25, True, INK, "lm")
    text(d, (x + 28, y + 120), "軽い質問 = Flash・思考なし = 0.24 Wh", 16, False, SUB, "lm")
    # gauge green -> white
    gx, gy, gw = x + 28, y + 150, w - 56
    rr(d, [gx, gy, gx + gw, gy + 12], 6, fill=(238, 243, 239), outline=LINE)
    fillw = gw * (math.log10(23) / 2)
    for i in range(int(fillw)):
        u = i / max(1, fillw)
        c = tuple(int(lerp((47, 125, 79)[k], (255, 255, 255)[k], u ** 1.4)) for k in range(3))
        d.line([gx + i, gy + 1, gx + i, gy + 11], fill=c)
    mxp = gx + fillw
    d.ellipse([mxp - 10, gy - 4, mxp + 10, gy + 16], fill=GREEN_D, outline=WHITE, width=3)
    for lab, u in [("軽い", 0), ("×10", .5), ("×100", 1)]:
        text(d, (gx + gw * u, gy + 34), lab, 15, False, SUB, "mm")
    text(d, (x + 28, y + 216), "今日 約37 Wh・6回", 24, True, INK, "lm")
    for i, (lab, val) in enumerate([("スマホの充電", "約2.5回分"), ("電気代", "約1.1円")]):
        cy = y + 262 + i * 62
        rr(d, [x + 28, cy - 24, x + w - 28, cy + 24], 14, fill=(247, 250, 247))
        text(d, (x + 48, cy), lab, 18, False, SUB, "lm")
        text(d, (x + w - 48, cy), val, 20, True, INK, "rm")
    rr(d, [x + 28, y + 392, x + w - 28, y + 440], 14, fill=LEAF_SOFT)
    text(d, (x + w / 2, y + 416), "冷却水 約40 mL ・ CO2 約4.6 g", 17, False, GREEN_D, "mm")

def base_img():
    img = Image.new("RGB", (W, H), BG)
    return img


# ---------- real device screenshots (body blurred, status/URL cropped out) ----------
SHOT_DIR = ROOT.parents[2] / "user" / "files"
SHOT_A = SHOT_DIR / "70DB3B58-6835-4504-A065-62B96D9D847F-photo-1A0ABEEE-54AB-42D2-9C1D-BDBC0DD74608.jpg"
SHOT_B = SHOT_DIR / "2C37C6A2-879F-43EA-A5DF-6F82EFC0B638-photo-7251848A-02D4-45ED-A3FD-09CB4AF18EC9.jpg"
def _blur_region(im, box, block=18):
    x0,y0,x1,y1=box; reg=im.crop(box)
    small=reg.resize((max(1,(x1-x0)//block),max(1,(y1-y0)//block)),Image.BILINEAR)
    im.paste(small.resize((x1-x0,y1-y0),Image.BILINEAR).filter(ImageFilter.GaussianBlur(6)),(x0,y0))
def _phone_shot(path, panel_shot=False):
    """実機スクショ: ステータス/URL/アプリバナーを切り落とし、本文をぼかす。"""
    im=Image.open(path).convert("RGB").crop((120,520,1206,2420))  # 1086x1900
    if panel_shot:
        _blur_region(im,(0,330,40,1530))      # パネル左の本文断片
    else:
        _blur_region(im,(0,180,470,330))      # バッジ左の本文断片
        _blur_region(im,(0,330,1086,1530))    # チャット本文
    return im
PHONE_REAL=_phone_shot(SHOT_A)
PHONE_PANEL=_phone_shot(SHOT_B,panel_shot=True)
PHONE_REAL_N=PHONE_REAL.crop((80,0,1006,1900))
PHONE_PANEL_N=PHONE_PANEL.crop((80,0,1006,1900))
BADGE_REAL=Image.open(SHOT_A).convert("RGB").crop((605,681,1169,823))   # 564x142
BADGE_GREEN=(35,122,77)
PANEL_REAL=Image.open(SHOT_B).convert("RGB").crop((130,840,1180,2320))  # 1050x1480
def paste_round(img, src, x, y, w, h, r=24):
    im=src.resize((int(w),int(h)),Image.LANCZOS).convert("RGBA")
    mask=Image.new("L",(int(w),int(h)),0)
    ImageDraw.Draw(mask).rounded_rectangle([0,0,int(w)-1,int(h)-1],radius=r,fill=255)
    img.paste(im,(int(x),int(y)),mask)
def real_phone(img, x, y, w, h, panel_shot=False):
    d=ImageDraw.Draw(img)
    rr(d,[x,y,x+w,y+h],44,fill=(24,28,26))
    paste_round(img, PHONE_PANEL if panel_shot else PHONE_REAL, x+10,y+10,w-20,h-20,36)
    rr(d,[x+w/2-52,y+18,x+w/2+52,y+40],11,fill=(24,28,26))
    return x+10,y+10,w-20,h-20
def fix_panel_numbers(img, x, y, w, h):
    """実機パネルの旧値(0.24Wh/軽い質問なみ)を現行値に描き直す。x,y,w,h はパネル切り出しの表示矩形。"""
    d=ImageDraw.Draw(img); sx,sy=w/1050,h/1480
    def R(box): return [x+box[0]*sx,y+box[1]*sy,x+box[2]*sx,y+box[3]*sy]
    d.rectangle(R([40,240,620,360]),fill=(247,249,247))
    text(d,(x+60*sx,y+300*sy),"約42.4 Wh・7回",int(72*sy),True,INK,"lm")
    d.rectangle(R([30,460,1020,1160]),fill=(247,249,247))
    text(d,(x+60*sx,y+505*sy),"今のモード",int(44*sy),False,SUB,"lm")
    leaf(d,x+95*sx,y+575*sy,34*sy,fill=GREEN_D,vein=GREEN_D)
    text(d,(x+150*sx,y+575*sy),"Neon 高：軽い質問の約23倍",int(54*sy),True,INK,"lm")
    text(d,(x+60*sx,y+640*sy),"軽い質問 = Flash・思考なし = 0.24 Wh",int(40*sy),False,SUB,"lm")
    gx,gy,gw=x+60*sx,y+700*sy,930*sx; fillw=gw*(math.log10(23)/2)
    rr(d,[gx,gy-8*sy,gx+gw,gy+8*sy],max(1,int(6*sy)),fill=(238,243,239),outline=LINE)
    for i in range(int(fillw)):
        u=i/max(1,fillw)
        c=tuple(int(lerp((47,125,79)[k],(255,255,255)[k],u**1.4)) for k in range(3))
        d.line([gx+i,gy-6*sy,gx+i,gy+6*sy],fill=c,width=max(1,int(12*sy)))
    mxp=gx+fillw; r=max(5,17*sy)
    d.ellipse([mxp-r,gy-r,mxp+r,gy+r],fill=GREEN_D,outline=WHITE,width=3)
    for lab,u in [("軽い",0),("×10",.5),("×100",1)]:
        text(d,(gx+gw*u,y+748*sy),lab,int(38*sy),False,SUB,"mm")
    text(d,(x+60*sx,y+835*sy),"身近な換算（今日分）",int(42*sy),True,SUB,"lm")
    text(d,(x+60*sx,y+925*sy),"スマホの充電",int(46*sy),False,SUB,"lm")
    text(d,(x+990*sx,y+925*sy),"約2.8回分",int(56*sy),True,INK,"rm")
    text(d,(x+60*sx,y+1045*sy),"電気代",int(46*sy),False,SUB,"lm")
    text(d,(x+990*sx,y+1045*sy),"約1.3円",int(56*sy),True,INK,"rm")
    d.rectangle(R([180,1370,1010,1460]),fill=(227,241,230))
    text(d,(x+600*sx,y+1415*sy),"冷却水 約46 mL ・ CO2 約5.3 g",int(50*sy),False,GREEN_D,"mm")

# ---------- video 1: demo ----------
def demo_frame(t):
    """実機スクショ土台: 左=実機iPhone(本文ぼかし)、右=実機バッジ拡大＋演出。"""
    img = base_img(); d = ImageDraw.Draw(img)
    panel_scene = 11.5 < t < 14.2
    px, py, pw, ph = real_phone(img, 56, 18, 340, 606, panel_shot=panel_scene)
    # badge rect on phone display
    bx = px + (605 - 120) / 1086 * pw; by = py + (681 - 520) / 1900 * ph
    bw2 = 564 / 1086 * pw; bh2 = 142 / 1900 * ph
    if panel_scene:
        # fix numbers on phone panel (panel crop inside phone coords)
        gx = px + (130 - 120) / 1086 * pw; gy = py + (840 - 520) / 1900 * ph
        fix_panel_numbers(img, gx, gy, 1050 / 1086 * pw, 1480 / 1900 * ph)
        paste_round(img, BADGE_REAL, bx, by, bw2, bh2, int(bh2 / 2))
        d = ImageDraw.Draw(img)
    # highlight ring on real badge
    if t < 2.0 or panel_scene:
        r = 6 + 3 * math.sin(t * 5)
        d.rounded_rectangle([bx - r, by - r, bx + bw2 + r, by + bh2 + r],
                            radius=bh2 / 2 + r, outline=(124, 203, 147), width=3)
    # right: zoomed real badge
    zx, zy, zw = 470, 96, 620
    zh = zw * 142 / 564
    zoom_in = ease(clamp((t - 0.6) / 0.9))
    zw2, zh2 = zw * (0.55 + 0.45 * zoom_in), zh * (0.55 + 0.45 * zoom_in)
    zx2, zy2 = zx + (zw - zw2) / 2, zy + (zh - zh2) / 2
    if not panel_scene:
        text(d, (zx, 58), "実機のバッジ（拡大）", 20, True, SUB, "lm")
        paste_round(img, BADGE_REAL, zx2, zy2, zw2, zh2, int(zh2 / 2))
    d = ImageDraw.Draw(img)
    leaf_cx, leaf_cy = zx2 + zw2 * 0.115, zy2 + zh2 * 0.5
    # send scene: question bubble over blurred body + touch on input
    if 2.0 < t < 6.0:
        q = "排熱について調べて"
        u = clamp((t - 2.4) / 1.0)
        qq = q[:max(1, int(len(q) * u))]
        qw = tw(d, qq, 19) + 40
        rr(d, [px + pw - 18 - qw, py + 300, px + pw - 18, py + 352], 24, fill=(46, 54, 50))
        text(d, (px + pw - 18 - qw / 2, py + 326), qq, 17, False, WHITE, "mm")
        text(d, (zx, 330), "質問を送る", 30, True, INK, "lm")
        text(d, (zx, 378), "モデルは Neon 高。重いモードほど", 21, False, SUB, "lm")
        text(d, (zx, 412), "バッジの倍率が大きくなる", 21, False, SUB, "lm")
    # generating: bulb over leaf (zoom + phone), streaming lines
    if 6.0 < t < 9.5:
        glow = 0.55 + 0.45 * math.sin(t * 22) ** 2
        if math.sin(t * 3.1) > 0.92: glow = 1.0
        # cover leaf with badge-green disc, draw bulb
        r = zh2 * 0.34
        d.ellipse([leaf_cx - r, leaf_cy - r, leaf_cx + r, leaf_cy + r], fill=BADGE_GREEN)
        bulb(d, leaf_cx, leaf_cy, zh2 * 0.20, glow=glow, shake=1.6, t=t)
        pr = bh2 * 0.42
        pcx, pcy = bx + bw2 * 0.115, by + bh2 / 2
        d.ellipse([pcx - pr, pcy - pr, pcx + pr, pcy + pr], fill=BADGE_GREEN)
        bulb(d, pcx, pcy, bh2 * 0.24, glow=glow, shake=0.8, t=t)
        for i in range(min(4, int((t - 6.2) / 0.7) + 1)):
            rr(d, [px + 22, py + 380 + i * 40, px + pw - 60 - i * 26, py + 402 + i * 40],
               11, fill=(70, 82, 76))
        text(d, (zx, 330), "計算中は豆電球がビリビリ発光", 30, True, INK, "lm")
        text(d, (zx, 378), "電気を使っていることが、その場で分かる", 21, False, SUB, "lm")
    # confirmed: chip + total count-up (redraw total on zoom badge)
    if t >= 9.5 and not panel_scene:
        u = ease(clamp((t - 9.5) / 0.9))
        total = 37 + 5.4 * u
        # cover old total text on zoom badge
        tx0, ty0 = zx2 + zw2 * 0.20, zy2 + zh2 * 0.58
        d.rectangle([tx0, ty0, zx2 + zw2 * 0.78, zy2 + zh2 * 0.92], fill=BADGE_GREEN)
        text(d, (tx0 + 4, zy2 + zh2 * 0.75),
             f"今日 約{total:.1f} Wh・{7 if u > 0.5 else 6}回",
             int(zh2 * 0.21), False, (205, 235, 215), "lm")
    if 9.5 < t < 11.5:
        u = clamp((t - 9.5) / 2.0)
        cy = zy + zh + 84 - ease(u) * 36
        a = 1 - clamp((u - 0.72) / 0.28)
        col = tuple(int(lerp(BG[k], GREEN_D[k], a)) for k in range(3))
        bgc = tuple(int(lerp(BG[k], LEAF_SOFT[k], a)) for k in range(3))
        rr(d, [zx + 150, cy - 26, zx + 390, cy + 26], 26, fill=bgc, outline=col, width=2)
        text(d, (zx + 270, cy), "+約5.4 Wh", 26, True, col, "mm")
        text(d, (zx, 430), "この質問は約5.4Wh", 30, True, INK, "lm")
        text(d, (zx, 478), "今日の合計に積み上がる", 21, False, SUB, "lm")
    # panel scene: zoomed real panel right
    if panel_scene:
        pw3, ph3 = 340, 480
        paste_round(img, PANEL_REAL, 700, 66, pw3, ph3, 22)
        fix_panel_numbers(img, 700, 66, pw3, ph3)
        d = ImageDraw.Draw(img)
        text(d, (470, 150), "タップで内訳", 30, True, INK, "lm")
        text(d, (470, 198), "軽い質問の何倍か、", 21, False, SUB, "lm")
        text(d, (470, 232), "換算と資源まで一目で", 21, False, SUB, "lm")
        text(d, (470, 290), "（実機パネル）", 18, False, SUB, "lm")
    # gust: drawn leaf flies out of zoom badge left, returns from right
    if t >= 14.2:
        u = (t - 14.2) / 2.3
        # cover real leaf
        r = zh2 * 0.30
        d.ellipse([leaf_cx - r, leaf_cy - r, leaf_cx + r, leaf_cy + r], fill=BADGE_GREEN)
        for i in range(3):
            ph = ((t - 14.2) * 0.85 + i * 0.33) % 1.0
            wx = zx + zw - 40 - ph * 560; wy = zy + 34 + i * 52
            ln = 64 * math.sin(ph * math.pi)
            if ln > 4:
                d.line([wx, wy, wx + ln, wy], fill=(90, 150, 115), width=4)
        if u < 0.34:
            v = u / 0.34
            lx = leaf_cx - 330 * v ** 2.4; ly = leaf_cy - 60 * v
            rot = -2.2 * v; alpha = 1 - clamp((v - 0.55) / 0.45)
        elif u < 0.52:
            lx = zx + zw + 60; ly = leaf_cy; rot = 0; alpha = 0
        else:
            v = (u - 0.52) / 0.48
            lx = leaf_cx + (zx + zw + 60 - leaf_cx) * (1 - ease(v)) ** 1.6
            ly = leaf_cy + math.sin(v * math.pi * 2.2) * 26 * (1 - v)
            rot = 1.8 * (1 - v); alpha = clamp(v / 0.16)
        if alpha > 0.02:
            col = tuple(int(lerp(BG[k], GREEN_D[k], alpha)) for k in range(3))
            leaf(d, lx, ly, 40, rot=rot, fill=col, vein=col)
        text(d, (zx, 430), "たまに風で葉が飛ばされて、戻ってくる", 28, True, INK, "lm")
    # touch indicators (phone)
    for tt, tx2, ty2 in [(5.6, px + pw - 44, py + ph - 92), (11.1, bx + bw2 / 2, by + bh2 / 2)]:
        if tt < t < tt + 0.55:
            u = (t - tt) / 0.55; r = 12 + u * 26
            d.ellipse([tx2 - r, ty2 - r, tx2 + r, ty2 + r], outline=(124, 203, 147), width=3)
            d.ellipse([tx2 - 7, ty2 - 7, tx2 + 7, ty2 + 7], fill=(124, 203, 147))
    cap = ("右上に、電力メーター（実機画面）" if t < 2.0 else
           "質問を送ると…" if t < 6.0 else
           "計算中は豆電球がビリビリ発光" if t < 9.5 else
           "この質問は約5.4Wh。今日の合計に積み上がる" if t < 11.5 else
           "タップで内訳。軽い質問の何倍か一目で" if t < 14.2 else
           "たまに風で葉が飛ばされて、戻ってくる")
    caption(img, cap, "Gemini電力メーター")
    return img


# ---------- video 2: chrome install ----------
def chrome_frame_old(t):
    img = base_img(); d = ImageDraw.Draw(img)
    if t < 9.2:
        bx, by, bw, bh = browser(d, "chrome://extensions")
        text(d, (bx + 44, by + 48), "拡張機能", 30, True, INK, "lm")
        # dev mode toggle
        on = t > 2.6
        text(d, (bx + bw - 300, by + 48), "デベロッパーモード", 19, False, INK, "lm")
        tx = bx + bw - 110
        rr(d, [tx, by + 32, tx + 58, by + 64], 16, fill=GREEN if on else (200, 208, 202))
        kx = tx + (42 if on else 16)
        if 2.2 < t < 2.6: kx = lerp(tx + 16, tx + 42, ease((t - 2.2) / 0.4))
        d.ellipse([kx - 13, by + 35, kx + 13, by + 61], fill=WHITE)
        if on:
            for i, lab in enumerate(["パッケージ化されていない拡張機能を読み込む",
                                     "拡張機能をパッケージ化", "更新"]):
                x = bx + 44 + i * 330
                hl = i == 0 and t > 3.4
                rr(d, [x, by + 92, x + 312, by + 140], 12,
                   fill=LEAF_SOFT if hl else WHITE, outline=GREEN if hl else LINE, width=2)
                text(d, (x + 156, by + 116), lab, 14 if i == 0 else 16, hl, GREEN_D if hl else SUB, "mm")
        if t < 5.6:
            # existing cards (generic)
            for i in range(2):
                x = bx + 44 + i * 480
                rr(d, [x, by + 190, x + 440, by + 330], 16, fill=WHITE, outline=LINE, width=2)
                rr(d, [x + 28, by + 222, x + 76, by + 270], 12, fill=(238, 243, 239))
                text(d, (x + 96, by + 238), "ほかの拡張機能", 19, True, INK, "lm")
                text(d, (x + 96, by + 272), "説明テキスト", 16, False, SUB, "lm")
        if 5.6 < t < 9.2:  # folder picker
            px, py, pw, ph = bx + 220, by + 150, 600, 360
            rr(d, [px, py, px + pw, py + ph], 16, fill=WHITE, outline=LINE, width=2)
            d.rounded_rectangle([px, py, px + pw, py + 52], radius=16, fill=(240, 245, 241))
            text(d, (px + 28, py + 26), "拡張機能のディレクトリを選択", 18, True, INK, "lm")
            for i, name in enumerate(["docs", "extension", "userscript"]):
                ry = py + 92 + i * 62
                sel = name == "extension" and t > 6.8
                if sel: rr(d, [px + 20, ry - 26, px + pw - 20, ry + 26], 12, fill=LEAF_SOFT)
                # folder icon
                rr(d, [px + 44, ry - 14, px + 92, ry + 16], 5, fill=(245, 200, 100))
                d.rectangle([px + 44, ry - 20, px + 66, ry - 12], fill=(245, 200, 100))
                text(d, (px + 112, ry), name, 20, sel, INK, "lm")
            bx2 = px + pw - 190
            rr(d, [bx2, py + ph - 64, bx2 + 150, py + ph - 18], 12,
               fill=GREEN if t > 7.6 else (200, 208, 202))
            text(d, (bx2 + 75, py + ph - 41), "フォルダーの選択", 16, True, WHITE, "mm")
    else:
        bx, by, bw, bh = browser(d)
        chat_base(d, bx, by, bw, bh)
        badge(d, bx + bw - 340, by + 16, t=t,
              leaf_dy=math.sin(t * 2) * 3.2, leaf_rot=math.sin(t * 2 + .6) * .14)
        if t < 12.6:  # consent panel
            px, py = bx + bw - 470, by + 92
            rr(d, [px, py, px + 430, py + 300], 22, fill=WHITE, outline=LINE, width=2)
            text(d, (px + 30, py + 42), "電力メーター", 20, True, SUB, "lm")
            text(d, (px + 30, py + 92), "文字数だけを数えます", 24, True, INK, "lm")
            text(d, (px + 30, py + 132), "質問や回答の本文は", 18, False, SUB, "lm")
            text(d, (px + 30, py + 162), "保存も送信もしません", 18, False, SUB, "lm")
            rr(d, [px + 30, py + 208, px + 400, py + 264], 16, fill=GREEN)
            text(d, (px + 215, py + 236), "同意してくわしい推定を使う", 19, True, WHITE, "mm")
    pts = [(0.6, 420, 470), (2.2, 60 + 1040 - 80, 36 + 52 + 48),
           (3.4, 60 + 44 + 156, 36 + 52 + 116), (4.6, 60 + 44 + 156, 36 + 52 + 116),
           (6.8, 60 + 220 + 200, 36 + 52 + 150 + 92 + 62),
           (8.2, 60 + 220 + 600 - 115, 36 + 52 + 150 + 360 - 41),
           (9.2, 60 + 220 + 600 - 115, 36 + 52 + 150 + 360 - 41),
           (11.4, 60 + 1040 - 470 + 215, 36 + 52 + 92 + 236),
           (12.4, 60 + 1040 - 470 + 215, 36 + 52 + 92 + 236),
           (14.0, 560, 500)]
    cx = cy = None; click = 0.0
    for (t0, x0, y0), (t1, x1, y1) in zip(pts, pts[1:]):
        if t0 <= t <= t1:
            u = ease_io((t - t0) / max(0.01, t1 - t0))
            cx, cy = lerp(x0, x1, u), lerp(y0, y1, u)
    if cx is not None:
        for ct in (2.4, 4.4, 6.9, 8.4, 12.0):
            if ct < t < ct + 0.45: click = (t - ct) / 0.45
        cursor(d, cx, cy, click)
    cap = ("Chromeで chrome://extensions を開く" if t < 2.2 else
           "デベロッパーモードをオン" if t < 3.4 else
           "「パッケージ化されていない拡張機能を読み込む」" if t < 5.6 else
           "extension フォルダを選ぶ" if t < 9.2 else
           "Geminiを開くと右上にバッジ" if t < 11.0 else
           "同意すれば計測スタート。本文は送りません")
    caption(img, cap, "Chromeへの入れ方")
    return img

def github_scene(d, t):
    bx, by, bw, bh = browser(d, "github.com/hann451/gemini-meter-private")
    # GitHub header (dark)
    d.rectangle([bx, by, bx + bw, by + 54], fill=(36, 41, 47))
    d.ellipse([bx + 24, by + 12, bx + 54, by + 42], fill=WHITE)
    text(d, (bx + 39, by + 27), "GH", 13, True, (36, 41, 47), "mm")
    rr(d, [bx + 76, by + 12, bx + 380, by + 42], 8, fill=(50, 56, 64), outline=(90, 98, 108))
    text(d, (bx + 92, by + 27), "Type / to search", 15, False, (170, 178, 188), "lm")
    # repo title
    text(d, (bx + 44, by + 96), "hann451", 24, False, (9, 105, 218), "lm")
    text(d, (bx + 44 + tw(d, "hann451", 24) + 8, by + 96), "/", 24, False, SUB, "lm")
    text(d, (bx + 44 + tw(d, "hann451", 24) + 30, by + 96), "gemini-meter-private",
         24, True, (9, 105, 218), "lm")
    rx = bx + 44 + tw(d, "hann451", 24) + 30 + tw(d, "gemini-meter-private", 24, True) + 16
    rr(d, [rx, by + 82, rx + 76, by + 110], 14, outline=LINE, width=2)
    text(d, (rx + 38, by + 96), "Private", 14, False, SUB, "mm")
    # tabs
    for i, lab in enumerate(["Code", "Issues", "Pull requests", "Actions"]):
        x = bx + 44 + i * 170
        text(d, (x, by + 146), lab, 18, i == 0, INK if i == 0 else SUB, "lm")
        if i == 0:
            d.line([x, by + 168, x + 56, by + 168], fill=(253, 140, 115), width=3)
    d.line([bx, by + 170, bx + bw, by + 170], fill=LINE, width=1)
    # branch + Code button
    rr(d, [bx + 44, by + 192, bx + 170, by + 236], 10, fill=(246, 248, 250), outline=LINE, width=2)
    text(d, (bx + 107, by + 214), "main", 17, True, INK, "mm")
    code_x, code_y = bx + bw - 220, by + 192
    rr(d, [code_x, code_y, code_x + 176, code_y + 44], 10, fill=(31, 136, 61))
    text(d, (code_x + 88, code_y + 22), "<>  Code  v", 19, True, WHITE, "mm")
    # file list
    rows = [("extension", "Chrome拡張機能"), ("userscript", "iPhone Safari版"),
            ("docs", "設計・紹介GIF"), ("README.md", "入れ方")]
    for i, (name, desc) in enumerate(rows):
        ry = by + 286 + i * 56
        d.line([bx + 44, ry - 28, bx + bw - 44, ry - 28], fill=(234, 238, 242), width=1)
        if name.endswith(".md"):
            rr(d, [bx + 60, ry - 13, bx + 84, ry + 15], 4, outline=SUB, width=2)
        else:
            rr(d, [bx + 58, ry - 10, bx + 92, ry + 14], 4, fill=(84, 174, 255))
            d.rectangle([bx + 58, ry - 16, bx + 74, ry - 8], fill=(84, 174, 255))
        text(d, (bx + 112, ry), name, 19, False, INK, "lm")
        text(d, (bx + 420, ry), desc, 16, False, SUB, "lm")
    if t > 2.2:  # Code dropdown
        mx, my = code_x - 190, code_y + 54
        rr(d, [mx, my, mx + 366, my + 236], 14, fill=WHITE, outline=LINE, width=2)
        text(d, (mx + 24, my + 34), "Clone", 17, True, INK, "lm")
        rr(d, [mx + 24, my + 58, mx + 342, my + 98], 8, fill=(246, 248, 250), outline=LINE)
        text(d, (mx + 38, my + 78), "https://github.com/hann451/...", 14, False, SUB, "lm")
        d.line([mx + 16, my + 122, mx + 350, my + 122], fill=(234, 238, 242), width=1)
        hl = t > 3.2
        if hl:
            rr(d, [mx + 12, my + 140, mx + 354, my + 196], 10, fill=LEAF_SOFT)
        text(d, (mx + 40, my + 168), "Download ZIP", 19, hl, GREEN_D if hl else INK, "lm")
    return code_x, code_y

def chrome_frame(t):
    if t < 5.5:
        img = base_img(); d = ImageDraw.Draw(img)
        if t < 4.2:
            code_x, code_y = github_scene(d, t)
            pts = [(0.4, 480, 470), (2.0, code_x + 88, code_y + 88 + 22),
                   (3.2, code_x + 20, code_y + 88 + 54 + 168), (4.2, code_x + 20, code_y + 88 + 54 + 168)]
            # note: browser() content starts at y=88; code_y already includes by
            pts = [(0.4, 480, 470), (2.0, code_x + 88, code_y + 22),
                   (3.2, code_x + 20, code_y + 54 + 168), (4.2, code_x + 20, code_y + 54 + 168)]
            cx = cy = None; click = 0.0
            for (t0, x0, y0), (t1, x1, y1) in zip(pts, pts[1:]):
                if t0 <= t <= t1:
                    u = ease_io((t - t0) / max(0.01, t1 - t0))
                    cx, cy = lerp(x0, x1, u), lerp(y0, y1, u)
            if cx is not None:
                for ct in (2.1, 3.7):
                    if ct < t < ct + 0.45: click = (t - ct) / 0.45
                cursor(d, cx, cy, click)
            cap = ("GitHubのリポジトリを開く" if t < 2.2 else
                   "緑の「Code」から「Download ZIP」")
        else:
            # downloaded zip -> expand
            text(d, (90, 110), "ダウンロードしたZIPを展開", 32, True, INK, "lm")
            u = ease(clamp((t - 4.2) / 0.9))
            # zip file
            rr(d, [150, 210, 470, 300], 16, fill=WHITE, outline=LINE, width=2)
            rr(d, [178, 238, 226, 286], 8, fill=(245, 200, 100))
            text(d, (248, 252), "gemini-meter-private-main.zip", 17, True, INK, "lm")
            text(d, (248, 282), "ダブルクリックで展開", 15, False, SUB, "lm")
            if u > 0.35:
                a = ease(clamp((u - 0.35) / 0.65))
                fy = 350 - (1 - a) * 26
                rr(d, [150, fy, 720, fy + 190], 16, fill=WHITE, outline=GREEN, width=2)
                for i, name in enumerate(["extension", "userscript", "docs"]):
                    ry = fy + 44 + i * 54
                    rr(d, [186, ry - 12, 228, ry + 14], 4, fill=(84, 174, 255))
                    text(d, (248, ry), name, 20, name == "extension", INK, "lm")
                text(d, (760, fy + 80), "この中の", 21, False, SUB, "lm")
                text(d, (760, fy + 118), "extension を使う", 24, True, GREEN_D, "lm")
            cursor(d, 330, 262, (t - 4.5) / 0.45 if 4.5 < t < 4.95 else 0.0)
            cap = "ZIPを展開して extension フォルダを用意"
        caption(img, cap, "Chromeへの入れ方")
        return img
    img = chrome_frame_old(t - 5.5)
    if t - 5.5 >= 9.2:
        # final badge: real device badge crop over drawn badge
        paste_round(img, BADGE_REAL, 748, 92, 324, 95, 47)
        d = ImageDraw.Draw(img)
        text(d, (748, 82), "バッジ実物（スマホ実機）", 15, False, SUB, "lm")
        caption(img, "Geminiを開くと右上にバッジ（実物はスマホ実機）"
                if t - 5.5 < 11.0 else "同意すれば計測スタート。本文は送りません",
                "Chromeへの入れ方")
    return img


# ---------- video 3: safari install ----------
def phone(d, x=430, y=18, w=300, h=606):
    rr(d, [x, y, x + w, y + h], 44, fill=(24, 28, 26))
    rr(d, [x + 10, y + 10, x + w - 10, y + h - 10], 36, fill=WHITE)
    rr(d, [x + w / 2 - 52, y + 18, x + w / 2 + 52, y + 40], 11, fill=(24, 28, 26))
    return x + 10, y + 10, w - 20, h - 20

def safari_frame(t):
    img = base_img(); d = ImageDraw.Draw(img)
    # side steps
    steps = ["1. Userscriptsを入れる", "2. スクリプトを置く",
             "3. Safari拡張を有効化", "4. Geminiで同意"]
    active = 0 if t < 3.6 else 1 if t < 7.0 else 2 if t < 10.4 else 3
    text(d, (70, 120), "iPhone Safariへの入れ方", 30, True, INK, "lm")
    for i, s in enumerate(steps):
        y = 200 + i * 78
        if i == active:
            rr(d, [56, y - 30, 400, y + 30], 16, fill=LEAF_SOFT)
        text(d, (80, y), s, 22, i == active, GREEN_D if i == active else SUB, "lm")
    px, py, pw, ph = phone(d)
    if t < 3.6:  # App Store
        text(d, (px + 24, py + 76), "App Store", 24, True, INK, "lm")
        rr(d, [px + 24, py + 116, px + 88, py + 180], 16, fill=(40, 90, 200))
        text(d, (px + 56, py + 148), "</>", 24, True, WHITE, "mm")
        text(d, (px + 104, py + 134), "Userscripts", 21, True, INK, "lm")
        text(d, (px + 104, py + 164), "Safari機能拡張・無料", 14, False, SUB, "lm")
        got = t > 2.6
        rr(d, [px + pw - 104, py + 196, px + pw - 24, py + 234], 19,
           fill=(238, 243, 239) if got else (40, 90, 200))
        text(d, (px + pw - 64, py + 215), "開く" if got else "入手", 17, True,
             SUB if got else WHITE, "mm")
        text(d, (px + 24, py + 300), "開いて、保存先フォルダを", 16, False, SUB, "lm")
        text(d, (px + 24, py + 330), "「このiPhone内」に固定", 16, False, SUB, "lm")
    elif t < 7.0:  # Files
        text(d, (px + 24, py + 76), "ファイル", 24, True, INK, "lm")
        text(d, (px + 24, py + 118), "このiPhone内 › Userscripts", 15, False, SUB, "lm")
        appear = clamp((t - 5.2) / 0.5)
        if appear > 0:
            fy = py + 190 - (1 - ease(appear)) * 30
            rr(d, [px + 24, fy, px + pw - 24, fy + 74], 14, fill=LEAF_SOFT, outline=GREEN, width=2)
            leaf(d, px + 58, fy + 37, 17, fill=GREEN_D, vein=GREEN_D)
            text(d, (px + 92, fy + 26), "gemini-meter", 17, True, INK, "lm")
            text(d, (px + 92, fy + 52), ".user.js", 15, False, SUB, "lm")
        text(d, (px + 24, py + 330), "スクリプトをこのフォルダへ", 16, False, SUB, "lm")
        text(d, (px + 24, py + 360), "AirDrop・メール等で送って配置", 16, False, SUB, "lm")
    elif t < 10.4:  # Settings
        text(d, (px + 24, py + 76), "設定", 24, True, INK, "lm")
        text(d, (px + 24, py + 118), "アプリ › Safari › 機能拡張", 15, False, SUB, "lm")
        rr(d, [px + 24, py + 150, px + pw - 24, py + 230], 16, fill=(247, 250, 247))
        text(d, (px + 44, py + 178), "Userscripts", 19, True, INK, "lm")
        on = t > 8.8
        tx = px + pw - 104
        rr(d, [tx, py + 196, tx + 58, py + 228], 16, fill=(52, 199, 89) if on else (200, 208, 202))
        kx = tx + (42 if on else 16)
        if 8.4 < t < 8.8: kx = lerp(tx + 16, tx + 42, ease((t - 8.4) / 0.4))
        d.ellipse([kx - 13, py + 199, kx + 13, py + 225], fill=WHITE)
        text(d, (px + 24, py + 286), "gemini.google.com を", 16, False, SUB, "lm")
        text(d, (px + 24, py + 316), "「常に許可」に", 16, False, SUB, "lm")
    else:  # Safari Gemini: real device screenshot + consent overlay
        paste_round(img, PHONE_PANEL_N if t >= 13.4 else PHONE_REAL_N,
                    px, py, pw, ph, 36)
        paste_round(img, BADGE_REAL, px + (605 - 200) / 926 * pw,
                    py + (681 - 520) / 1900 * ph, 564 / 926 * pw, 142 / 1900 * ph, 22)
        d = ImageDraw.Draw(img)
        if t >= 13.4:
            gx = px + (130 - 200) / 926 * pw; gy = py + (840 - 520) / 1900 * ph
            fix_panel_numbers(img, gx, gy, 1050 / 926 * pw, 1480 / 1900 * ph)
            d = ImageDraw.Draw(img)
            text(d, (80, 540), "実機画面で計測スタート", 22, True, GREEN_D, "lm")
        else:
            cy = py + 250
            rr(d, [px + 20, cy, px + pw - 20, cy + 210], 20, fill=WHITE, outline=LINE, width=2)
            text(d, (px + 40, cy + 38), "文字数だけを数えます", 19, True, INK, "lm")
            text(d, (px + 40, cy + 76), "本文は保存も送信もしません", 15, False, SUB, "lm")
            rr(d, [px + 40, cy + 116, px + pw - 40, cy + 170], 14, fill=GREEN)
            text(d, (px + pw / 2, cy + 143), "同意してくわしい推定を使う", 14, True, WHITE, "mm")
            text(d, (80, 540), "バッジは実機画面", 22, True, GREEN_D, "lm")
    # touch indicator
    touches = [(2.4, 430 + 10 + 280 - 64, 18 + 10 + 215),
               (5.4, 580, 18 + 10 + 227),
               (8.6, 430 + 10 + 280 - 75, 18 + 10 + 212),
               (12.6, 580, 18 + 10 + 250 + 143)]
    for tt, tx2, ty2 in touches:
        if tt < t < tt + 0.55:
            u = (t - tt) / 0.55
            r = 12 + u * 26
            d.ellipse([tx2 - r, ty2 - r, tx2 + r, ty2 + r], outline=GREEN, width=3)
            d.ellipse([tx2 - 7, ty2 - 7, tx2 + 7, ty2 + 7], fill=GREEN)
    cap = ("App Storeで「Userscripts」（無料）を入れる" if t < 3.6 else
           "gemini-meter.user.js をフォルダに置く" if t < 7.0 else
           "設定でSafari機能拡張を有効化" if t < 10.4 else
           "SafariでGeminiを開き、同意して開始")
    caption(img, cap, "Safariへの入れ方")
    return img

VIDEOS = [
    ("demo", demo_frame, 16.5),
    ("install-chrome", chrome_frame, 19.5),
    ("install-safari", safari_frame, 14.5),
]

def build(name, fn, dur):
    fdir = FRAMES / name
    if fdir.exists(): shutil.rmtree(fdir)
    fdir.mkdir(parents=True)
    n = int(dur * FPS)
    for i in range(n):
        fn(i / FPS).save(fdir / f"f{i:04d}.png")
    mp4 = ROOT / f"{name}.mp4"
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-framerate", str(FPS),
                    "-i", str(fdir / "f%04d.png"), "-c:v", "libx264", "-crf", "16",
                    "-pix_fmt", "yuv420p", str(mp4)], check=True)
    pal = fdir / "palette.png"; gif = ROOT / f"{name}.gif"
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(mp4),
                    "-vf", f"fps={FPS},scale={W}:-1:flags=lanczos,palettegen=max_colors=192:stats_mode=diff",
                    str(pal)], check=True)
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", str(mp4), "-i", str(pal),
                    "-lavfi", f"fps={FPS},scale={W}:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle",
                    str(gif)], check=True)
    print(name, f"{dur}s", gif.stat().st_size // 1024, "KB")

if __name__ == "__main__":
    import sys
    only = sys.argv[1] if len(sys.argv) > 1 else None
    for name, fn, dur in VIDEOS:
        if only and name != only: continue
        build(name, fn, dur)
