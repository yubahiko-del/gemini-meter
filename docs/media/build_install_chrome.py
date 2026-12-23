#!/usr/bin/env python3
"""install-chrome.gif を生成する（Chromeへの入れ方、実画面に近い描画で再現）。

設計:
- クリックできる要素は TARGETS に名前付きの矩形 (x, y, w, h) として一度だけ定義する。
  要素の描画も、ポインターの到達点（矩形の中心）も、この矩形から計算する。
- ポインターは全シーンを通して1つだけ。ウェイポイント間は ease-in-out で補間する。
- クリックの瞬間と波紋が広がる間、ポインター先端が矩形の中心にあることをビルド前に assert で確かめる。
- 20fps、1160x720（ステージ640 + キャプション帯80）、ffmpeg の palette で GIF 化する。

実行:  python3 build_install_chrome.py [--frames DIR]
  install-chrome.gif と targets.txt をこのスクリプトと同じ場所に書き出す。
  --frames DIR を付けると、各クリックの瞬間と各シーン中央のフレームを PNG で DIR に保存する。
"""
import math, subprocess, shutil, sys, tempfile
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "install-chrome.gif"
TARGETS_TXT = ROOT / "targets.txt"
W, H, STAGE = 1160, 720, 640
FPS = 20
DUR = 24.0
MAX_BYTES = 10 * 1024 * 1024
REG = "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"
BOLD = "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc"
BADGE_SRC = (ROOT.parents[2] / "user" / "files" /
             "70DB3B58-6835-4504-A065-62B96D9D847F-photo-1A0ABEEE-54AB-42D2-9C1D-BDBC0DD74608.jpg")
BADGE_CROP = (605, 681, 1169, 823)   # 564x142, real badge on phone

_fonts = {}
def F(size, bold=False):
    k = (size, bold)
    if k not in _fonts:
        _fonts[k] = ImageFont.truetype(BOLD if bold else REG, size)
    return _fonts[k]

# ---------- palette (white base + product green, no signal colours) ----------
BG = (243, 246, 244); INK = (29, 42, 32); SUB = (85, 102, 90); MUTED = (110, 124, 114)
GREEN = (31, 110, 70); GREEN_D = (24, 88, 56); LEAF_SOFT = (227, 241, 230)
LINE = (214, 222, 217); WHITE = (255, 255, 255); BAND = (20, 42, 30)
KEY = (134, 214, 160)                     # caption keyword colour on the dark band
GH_GREEN = (31, 136, 61); GH_DARK = (36, 41, 47); GH_LINK = (9, 105, 218)
CHROME_BLUE = (26, 115, 232); CHROME_BAR = (222, 227, 233); OMNI = (241, 243, 244)
FOLDER = (122, 166, 214)

def clamp(v, a=0.0, b=1.0): return max(a, min(b, v))
def ease_out(u): u = clamp(u); return 1 - (1 - u) ** 3
def ease_io(u):
    u = clamp(u)
    return 4 * u ** 3 if u < 0.5 else 1 - (-2 * u + 2) ** 3 / 2
def lerp(a, b, u): return a + (b - a) * u
def mix(c1, c2, u): return tuple(int(round(lerp(c1[i], c2[i], u))) for i in range(3))
def rr(d, box, r, **kw): d.rounded_rectangle(box, radius=r, **kw)
def text(d, xy, s, size=18, bold=False, fill=INK, anchor="la"):
    d.text(xy, s, font=F(size, bold), fill=fill, anchor=anchor)
def tw(d, s, size=18, bold=False): return d.textlength(s, font=F(size, bold))
def fit(d, s, size, maxw, bold=False):
    if tw(d, s, size, bold) <= maxw: return s
    while s and tw(d, s + "...", size, bold) > maxw: s = s[:-1]
    return s + "..."

# ---------- layout: every clickable element is defined ONCE here ----------
class R:
    def __init__(self, x, y, w, h):
        self.x, self.y, self.w, self.h = x, y, w, h
    @property
    def box(self): return [self.x, self.y, self.x + self.w, self.y + self.h]
    @property
    def c(self): return (self.x + self.w / 2, self.y + self.h / 2)

BX, BY, BW, BH = 40, 58, 1080, 572            # browser window
CT = BY + 84                                  # browser content top (142)
CB = BY + BH                                  # browser content bottom (630)

DD = R(BX + BW - 40 - 384, 330, 384, 214)     # GitHub Code dropdown panel
FM = R(150, 70, 860, 540)                     # file manager window
PK = R(250, 150, 660, 430)                    # folder picker dialog
PANEL = R(BX + BW - 24 - 380, 262, 380, 300)  # meter panel under the badge

TARGETS = {
    "CODE_BTN":    R(BX + BW - 40 - 124, 286, 124, 36),
    "DL_ZIP":      R(DD.x + 8, DD.y + 164, 368, 40),
    "ZIP_FILE":    R(370, 180, 140, 140),
    "NEW_FOLDER":  R(530, 180, 140, 140),
    "FM_EXT":      R(370, 180, 140, 140),
    "OMNIBOX":     R(BX + 120, BY + 45, BW - 240, 32),
    "DEV_TOGGLE":  R(BX + BW - 80, 158, 44, 24),
    "LOAD_BTN":    R(BX + 24, 212, 340, 38),
    "PICK_EXT":    R(PK.x + 16, PK.y + 156, PK.w - 32, 44),
    "PICK_SELECT": R(PK.x + PK.w - 16 - 120, 520, 120, 40),
    "EXT_CARD":    R(BX + 24, 280, 400, 170),
    "BADGE":       R(BX + BW - 24 - 300, 172, 300, 76),
    "CONSENT":     R(PANEL.x + 24, PANEL.y + 222, 332, 52),
}
T = TARGETS
for _n, _r in T.items():   # even sizes -> integer centres -> tip lands on an exact pixel
    assert _r.w % 2 == 0 and _r.h % 2 == 0, _n

# ---------- timeline ----------
SCENES = [  # (start, name, step index 0..4)
    (0.0, "github", 0), (4.8, "files", 1), (8.8, "extensions", 2),
    (12.6, "picker", 3), (16.6, "gemini", 4),
]
ALL_DONE = 20.0
STEPS = ["ZIPを入手", "展開", "拡張機能ページ", "フォルダを選ぶ", "Geminiで同意"]
CAPTIONS = [  # [ ] = keyword (green)
    (0.0,  "GitHubのリポジトリで、緑の[「Code」]を押す"),
    (1.9,  "[「Download ZIP」]でまとめて入手"),
    (4.8,  "ZIPを[ダブルクリックで展開]"),
    (7.4,  "中の[extension]フォルダを使う"),
    (8.8,  "Chromeで[chrome://extensions]を開く"),
    (10.4, "右上の[デベロッパーモード]をオン"),
    (11.6, "[「パッケージ化されていない拡張機能を読み込む」]"),
    (12.6, "[extension]フォルダを選んで[「選択」]"),
    (14.7, "[Gemini電力メーター]が追加された"),
    (16.6, "Geminiを開くと右上に[バッジ]が出る"),
    (18.5, "パネルの[「同意してくわしい推定を使う」]を押す"),
    (20.0, "[計測スタート]。質問や回答の本文は保存も送信もしない"),
]

START = (560, 560)
REST_END = (T["CONSENT"].c[0] - 150, T["CONSENT"].c[1] + 80)
# pointer waypoints: (time, target-name or (x, y)); target positions come from TARGETS only
WAYPOINTS = [
    (0.0, START), (0.5, START),
    (1.3, "CODE_BTN"), (1.8, "CODE_BTN"),
    (2.5, "DL_ZIP"), (3.3, "DL_ZIP"),
    (5.5, "ZIP_FILE"), (6.4, "ZIP_FILE"),
    (7.0, "NEW_FOLDER"), (7.6, "NEW_FOLDER"),
    (8.2, "FM_EXT"), (8.9, "FM_EXT"),
    (9.4, "OMNIBOX"), (10.4, "OMNIBOX"),
    (11.0, "DEV_TOGGLE"), (11.5, "DEV_TOGGLE"),
    (12.3, "LOAD_BTN"), (12.8, "LOAD_BTN"),
    (13.3, "PICK_EXT"), (13.8, "PICK_EXT"),
    (14.3, "PICK_SELECT"), (14.8, "PICK_SELECT"),
    (15.4, "EXT_CARD"), (16.7, "EXT_CARD"),
    (17.6, "BADGE"), (18.7, "BADGE"),
    (19.4, "CONSENT"), (20.2, "CONSENT"),
    (21.0, REST_END),
]
CLICKS = [  # (time, target) — all on the 20fps frame grid
    (1.4, "CODE_BTN"), (2.9, "DL_ZIP"),
    (5.6, "ZIP_FILE"), (5.75, "ZIP_FILE"),
    (7.1, "NEW_FOLDER"), (7.25, "NEW_FOLDER"),
    (9.45, "OMNIBOX"), (11.1, "DEV_TOGGLE"), (12.4, "LOAD_BTN"),
    (13.4, "PICK_EXT"), (14.35, "PICK_SELECT"),
    (18.3, "BADGE"), (19.6, "CONSENT"),
]
RIPPLE = 0.4

def _pt(p): return T[p].c if isinstance(p, str) else p

def pointer_pos(t):
    if t <= WAYPOINTS[0][0]: return _pt(WAYPOINTS[0][1])
    for (t0, p0), (t1, p1) in zip(WAYPOINTS, WAYPOINTS[1:]):
        if t0 <= t <= t1:
            a, b = _pt(p0), _pt(p1)
            u = ease_io((t - t0) / (t1 - t0))
            return (lerp(a[0], b[0], u), lerp(a[1], b[1], u))
    return _pt(WAYPOINTS[-1][1])

def clicked(name, t): return any(n == name and ct <= t for ct, n in CLICKS)
def click_time(name, k=0): return [ct for ct, n in CLICKS if n == name][k]

ARRIVE = {}
for _t, _p in WAYPOINTS:
    if isinstance(_p, str) and _p not in ARRIVE:
        ARRIVE[_p] = _t

# ---------- common drawing ----------
def draw_pointer(d, x, y, t):
    for ct, _n in CLICKS:
        if ct <= t < ct + RIPPLE:
            u = (t - ct) / RIPPLE
            r = 6 + ease_out(u) * 24
            col = mix(GREEN, WHITE, u * 0.85)
            d.ellipse([x - r, y - r, x + r, y + r], outline=col, width=3)
    pts = [(0, 0), (0, 24), (6, 18.5), (10, 27.5), (14, 25.8), (10, 17), (17, 17)]
    d.polygon([(x + px, y + py) for px, py in pts], fill=WHITE, outline=INK, width=2)

def window_controls(d, x, y, col=SUB):
    d.line([x, y, x + 12, y], fill=col, width=2)
    d.rectangle([x + 34, y - 6, x + 46, y + 6], outline=col, width=2)
    d.line([x + 68, y - 6, x + 80, y + 6], fill=col, width=2)
    d.line([x + 68, y + 6, x + 80, y - 6], fill=col, width=2)

def check(d, cx, cy, s, col, width=3):
    d.line([(cx - s * 0.45, cy), (cx - s * 0.1, cy + s * 0.35), (cx + s * 0.5, cy - s * 0.35)],
           fill=col, width=width, joint="curve")

def caret(d, cx, cy, s, col):
    d.polygon([(cx - s, cy - s / 2), (cx + s, cy - s / 2), (cx, cy + s / 2)], fill=col)

def browser(d, tab_title, url, typed=None, focus=False, download=False):
    rr(d, [BX, BY, BX + BW, BY + BH], 12, fill=WHITE, outline=LINE, width=1)
    d.rounded_rectangle([BX, BY, BX + BW, BY + 38], radius=12, fill=CHROME_BAR)
    d.rectangle([BX, BY + 26, BX + BW, BY + 38], fill=CHROME_BAR)
    rr(d, [BX + 12, BY + 6, BX + 272, BY + 44], 10, fill=WHITE)
    d.ellipse([BX + 26, BY + 17, BX + 40, BY + 31], fill=(190, 198, 192))
    text(d, (BX + 50, BY + 24), fit(d, tab_title, 14, 210), 14, False, INK, "lm")
    text(d, (BX + 292, BY + 23), "+", 20, False, SUB, "lm")
    window_controls(d, BX + BW - 110, BY + 20)
    d.rectangle([BX + 1, BY + 38, BX + BW - 1, BY + 84], fill=WHITE)
    d.line([BX, BY + 84, BX + BW, BY + 84], fill=LINE, width=1)
    ty = BY + 61
    for i, ch in enumerate(["<", ">"]):
        text(d, (BX + 26 + i * 30, ty), ch, 20, False, SUB, "mm")
    d.arc([BX + 78, ty - 9, BX + 96, ty + 9], 40, 340, fill=SUB, width=2)
    o = T["OMNIBOX"]
    rr(d, o.box, 16, fill=WHITE if focus else OMNI, outline=CHROME_BLUE if focus else None, width=2)
    s = typed if typed is not None else url
    text(d, (o.x + 20, o.c[1]), s, 15, False, INK, "lm")
    if focus and typed is not None:
        cx = o.x + 22 + tw(d, s, 15)
        d.line([cx, o.c[1] - 9, cx, o.c[1] + 9], fill=INK, width=2)
    px = BX + BW - 96
    rr(d, [px - 8, ty - 8, px + 8, ty + 8], 3, outline=SUB, width=2)
    if download:
        dx = BX + BW - 64
        d.line([dx, ty - 9, dx, ty + 4], fill=CHROME_BLUE, width=2)
        d.polygon([(dx - 6, ty - 1), (dx + 6, ty - 1), (dx, ty + 6)], fill=CHROME_BLUE)
        d.line([dx - 8, ty + 9, dx + 8, ty + 9], fill=CHROME_BLUE, width=2)
    for i in range(3):
        d.ellipse([BX + BW - 30, ty - 8 + i * 7, BX + BW - 26, ty - 4 + i * 7], fill=SUB)

def folder_icon(d, cx, cy, s=1.0, col=FOLDER):
    w, h = 64 * s, 46 * s
    x0, y0 = cx - w / 2, cy - h / 2
    rr(d, [x0, y0 - 8 * s, x0 + w * 0.42, y0 + 6 * s], max(1, int(4 * s)), fill=col)
    rr(d, [x0, y0, x0 + w, y0 + h], max(1, int(6 * s)), fill=col)
    d.line([x0 + 2, y0 + 8 * s, x0 + w - 2, y0 + 8 * s], fill=mix(col, WHITE, 0.35), width=2)

def zip_icon(d, cx, cy, s=1.0):
    w, h = 50 * s, 62 * s
    x0, y0 = cx - w / 2, cy - h / 2
    rr(d, [x0, y0, x0 + w, y0 + h], max(1, int(5 * s)), fill=(236, 240, 237), outline=(150, 162, 154), width=2)
    for i in range(5):
        yy = y0 + 6 * s + i * 7 * s
        off = 4 * s if i % 2 else 0
        d.rectangle([cx - 4 * s + off, yy, cx + off, yy + 5 * s], fill=(120, 132, 124))
    if s >= 0.8:
        rr(d, [x0 + 6 * s, y0 + h - 18 * s, x0 + w - 6 * s, y0 + h - 6 * s], 3, fill=(120, 132, 124))
        text(d, (cx, y0 + h - 12 * s), "ZIP", int(10 * s), True, WHITE, "mm")

def file_icon(d, cx, cy, s=1.0):
    w, h = 46 * s, 58 * s
    x0, y0 = cx - w / 2, cy - h / 2
    rr(d, [x0, y0, x0 + w, y0 + h], max(1, int(5 * s)), fill=WHITE, outline=(150, 162, 154), width=2)
    for i in range(4):
        yy = y0 + 16 * s + i * 9 * s
        d.line([x0 + 9 * s, yy, x0 + w - 9 * s, yy], fill=(190, 198, 192), width=2 if s > 0.5 else 1)

def leaf_logo(d, cx, cy, s, col):
    pts = []
    rot = -0.7
    for i in range(32):
        a = i / 32 * 2 * math.pi
        x = math.cos(a) * s * 0.55
        y = math.sin(a) * s * 0.36 * (0.6 + 0.4 * math.cos(a))
        pts.append((cx + x * math.cos(rot) - y * math.sin(rot), cy + x * math.sin(rot) + y * math.cos(rot)))
    d.polygon(pts, outline=col, width=max(2, int(s / 9)))
    b = [(-0.06, -0.3), (0.16, -0.3), (0.02, -0.02), (0.17, -0.02), (-0.1, 0.33), (-0.01, 0.06), (-0.17, 0.06)]
    d.polygon([(cx + x * s, cy + y * s) for x, y in b], fill=col)

def toggle(d, r, on_u, col_on=CHROME_BLUE):
    track = mix((190, 198, 194), mix(col_on, WHITE, 0.55), on_u)
    rr(d, [r.x, r.y + 5, r.x + r.w, r.y + r.h - 5], (r.h - 10) // 2, fill=track)
    kx = lerp(r.x + r.h / 2, r.x + r.w - r.h / 2, on_u)
    knob = mix(WHITE, col_on, on_u)
    d.ellipse([kx - r.h / 2, r.y, kx + r.h / 2, r.y + r.h], fill=knob,
              outline=(170, 178, 172) if on_u < 0.5 else knob)

def highlight(d, r, u, pad=5, radius=10):
    if u <= 0: return
    rr(d, [r.x - pad, r.y - pad, r.x + r.w + pad, r.y + r.h + pad], radius, outline=mix(WHITE, GREEN, u), width=3)

# ---------- scenes ----------
def scene_github(img, d, t):
    dl_t = click_time("DL_ZIP")
    browser(d, "hann451/gemini-meter-private", "github.com/hann451/gemini-meter-private",
            download=t >= dl_t + 0.15)
    d.rectangle([BX + 1, CT, BX + BW - 1, CT + 48], fill=GH_DARK)
    d.ellipse([BX + 24, CT + 10, BX + 52, CT + 38], fill=WHITE)
    d.ellipse([BX + 31, CT + 17, BX + 45, CT + 31], fill=GH_DARK)
    text(d, (BX + 68, CT + 24), "hann451", 16, True, WHITE, "lm")
    x2 = BX + 68 + tw(d, "hann451", 16, True)
    text(d, (x2 + 8, CT + 24), "/", 16, False, (150, 158, 168), "lm")
    text(d, (x2 + 22, CT + 24), "gemini-meter-private", 16, True, WHITE, "lm")
    rr(d, [BX + BW - 300, CT + 10, BX + BW - 24, CT + 38], 6, outline=(90, 98, 108), width=1)
    text(d, (BX + BW - 286, CT + 24), "Type / to search", 14, False, (170, 178, 188), "lm")
    y = CT + 72
    text(d, (BX + 40, y), "hann451", 22, False, GH_LINK, "lm")
    a = BX + 40 + tw(d, "hann451", 22)
    text(d, (a + 8, y), "/", 22, False, SUB, "lm")
    text(d, (a + 26, y), "gemini-meter-private", 22, True, GH_LINK, "lm")
    for i, lab in enumerate(["Code", "Issues", "Pull requests", "Actions"]):
        x = BX + 40 + i * 150
        text(d, (x, 248), lab, 16, i == 0, INK if i == 0 else SUB, "lm")
        if i == 0:
            d.line([x - 6, 266, x + tw(d, lab, 16, True) + 6, 266], fill=(253, 140, 115), width=3)
    d.line([BX + 1, 268, BX + BW - 1, 268], fill=LINE, width=1)
    rr(d, [BX + 40, 286, BX + 150, 322], 6, fill=(246, 248, 250), outline=LINE, width=1)
    text(d, (BX + 62, 304), "main", 15, True, INK, "lm")
    caret(d, BX + 132, 305, 5, SUB)
    rr(d, [BX + 164, 286, BX + 300, 322], 6, outline=LINE, width=1)
    text(d, (BX + 180, 304), "Go to file", 14, False, SUB, "lm")
    cb = T["CODE_BTN"]
    pressed = clicked("CODE_BTN", t)
    rr(d, cb.box, 6, fill=(26, 117, 52) if pressed else GH_GREEN)
    text(d, (cb.x + 18, cb.c[1]), "<>", 15, True, WHITE, "lm")
    text(d, (cb.x + 48, cb.c[1]), "Code", 16, True, WHITE, "lm")
    caret(d, cb.x + cb.w - 18, cb.c[1] + 1, 5, WHITE)
    lx, ly, lw = BX + 40, 340, BW - 80
    rr(d, [lx, ly, lx + lw, ly + 220], 8, outline=LINE, width=1)
    d.rounded_rectangle([lx + 1, ly + 1, lx + lw - 1, ly + 44], radius=8, fill=(246, 248, 250))
    d.ellipse([lx + 16, ly + 12, lx + 36, ly + 32], fill=(200, 208, 202))
    text(d, (lx + 46, ly + 22), "hann451", 14, True, INK, "lm")
    text(d, (lx + 56 + tw(d, "hann451", 14, True), ly + 22), "Update README", 14, False, SUB, "lm")
    rows = [("extension", "dir", "Chrome拡張機能"), ("userscript", "dir", "iPhone Safari版"),
            ("docs", "dir", "設計と紹介GIF"), ("README.md", "file", "入れ方")]
    for i, (name, kind, desc) in enumerate(rows):
        ry = ly + 44 + i * 44
        d.line([lx + 1, ry, lx + lw - 1, ry], fill=(234, 238, 242), width=1)
        cy = ry + 22
        if kind == "dir": folder_icon(d, lx + 30, cy + 2, 0.3, (84, 174, 255))
        else: file_icon(d, lx + 30, cy, 0.3)
        text(d, (lx + 56, cy), name, 15, False, INK, "lm")
        text(d, (lx + 330, cy), desc, 14, False, SUB, "lm")
    # Code dropdown (fades + slides in, drawn on a crop of the page so corners stay clean)
    ct = click_time("CODE_BTN")
    if t >= ct + 0.05:
        u = ease_out((t - ct - 0.05) / 0.25)
        oy = int(round((1 - u) * -8))
        box = (DD.x, DD.y + oy, DD.x + DD.w + 1, DD.y + DD.h + oy + 1)
        layer = img.crop(box)
        ld = ImageDraw.Draw(layer)
        rr(ld, [0, 0, DD.w, DD.h], 10, fill=WHITE, outline=LINE, width=1)
        text(ld, (20, 26), "Local", 15, True, INK, "lm")
        ld.line([14, 42, 70, 42], fill=(253, 140, 115), width=3)
        text(ld, (96, 26), "Codespaces", 15, False, SUB, "lm")
        ld.line([1, 44, DD.w - 1, 44], fill=LINE, width=1)
        text(ld, (20, 66), "Clone", 14, True, INK, "lm")
        rr(ld, [20, 82, DD.w - 20, 114], 6, fill=(246, 248, 250), outline=LINE, width=1)
        text(ld, (32, 98), fit(ld, "https://github.com/hann451/gemini-meter-private.git", 13, DD.w - 64),
             13, False, SUB, "lm")
        text(ld, (20, 138), "Open with GitHub Desktop", 14, False, INK, "lm")
        ld.line([1, 156, DD.w - 1, 156], fill=LINE, width=1)
        dz = T["DL_ZIP"]; rx, ry = dz.x - DD.x, dz.y - DD.y
        hov = clamp((t - (click_time("DL_ZIP") - 0.6)) / 0.3)
        if hov > 0:
            rr(ld, [rx, ry, rx + dz.w, ry + dz.h], 6, fill=mix(WHITE, LEAF_SOFT, hov))
        zip_icon(ld, rx + 26, ry + dz.h / 2, 0.42)
        text(ld, (rx + 48, ry + dz.h / 2), "Download ZIP", 15, hov > 0.5, GREEN_D if hov > 0.5 else INK, "lm")
        mask = Image.new("L", layer.size, int(255 * u))
        img.paste(layer, (box[0], box[1]), mask)
    # Chrome download bubble
    if t >= dl_t + 0.15:
        u = ease_out((t - dl_t - 0.15) / 0.3)
        bx, by = BX + BW - 344, BY + 80 + int((1 - u) * -6)
        rr(d, [bx + 2, by + 3, bx + 332, by + 81], 10, fill=(225, 230, 227))
        rr(d, [bx, by, bx + 330, by + 78], 10, fill=WHITE, outline=LINE, width=1)
        zip_icon(d, bx + 34, by + 39, 0.5)
        text(d, (bx + 62, by + 27), "gemini-meter-private-main.zip", 14, True, INK, "lm")
        prog = clamp((t - dl_t - 0.3) / 0.8)
        if prog < 1:
            rr(d, [bx + 62, by + 50, bx + 310, by + 56], 3, fill=(226, 232, 228))
            rr(d, [bx + 62, by + 50, bx + 62 + max(6, 248 * ease_out(prog)), by + 56], 3, fill=GREEN)
        else:
            check(d, bx + 70, by + 53, 12, GREEN, 2)
            text(d, (bx + 82, by + 53), "ダウンロード完了", 14, False, GREEN_D, "lm")

def scene_files(img, d, t):
    rr(d, FM.box, 12, fill=WHITE, outline=LINE, width=1)
    d.rounded_rectangle([FM.x, FM.y, FM.x + FM.w, FM.y + 40], radius=12, fill=(236, 240, 237))
    d.rectangle([FM.x, FM.y + 28, FM.x + FM.w, FM.y + 40], fill=(236, 240, 237))
    window_controls(d, FM.x + FM.w - 110, FM.y + 20)
    opened = t >= click_time("NEW_FOLDER", 1) + 0.1
    title = "gemini-meter-private-main" if opened else "ダウンロード"
    text(d, (FM.x + 20, FM.y + 20), title, 15, True, INK, "lm")
    rr(d, [FM.x + 196, FM.y + 52, FM.x + FM.w - 20, FM.y + 84], 6, fill=OMNI)
    path = "ダウンロード  >  gemini-meter-private-main" if opened else "ダウンロード"
    text(d, (FM.x + 212, FM.y + 68), path, 14, False, SUB, "lm")
    d.line([FM.x + 180, FM.y + 40, FM.x + 180, FM.y + FM.h], fill=LINE, width=1)
    for i, s in enumerate(["デスクトップ", "ダウンロード", "ドキュメント"]):
        yy = FM.y + 112 + i * 40
        if s == "ダウンロード":
            rr(d, [FM.x + 10, yy - 16, FM.x + 170, yy + 16], 6, fill=LEAF_SOFT)
        folder_icon(d, FM.x + 32, yy + 1, 0.3)
        text(d, (FM.x + 52, yy), s, 14, s == "ダウンロード", INK, "lm")

    def tile(r, kind, label, sel=0.0):
        if sel > 0:
            rr(d, r.box, 10, fill=mix(WHITE, LEAF_SOFT, sel), outline=mix(WHITE, GREEN, sel), width=2)
        cx, cy = r.c[0], r.y + 56
        if kind == "zip": zip_icon(d, cx, cy, 1.0)
        elif kind == "dir": folder_icon(d, cx, cy, 1.0)
        else: file_icon(d, cx, cy, 0.95)
        lines = [label] if tw(d, label, 13) <= r.w - 10 else [label[:15], label[15:]]
        for k, ln in enumerate(lines):
            text(d, (cx, r.y + 104 + k * 18), ln, 13, sel > 0.5, INK, "mm")

    if not opened:
        zf = T["ZIP_FILE"]
        sel = clamp((t - click_time("ZIP_FILE")) / 0.15) if clicked("ZIP_FILE", t) else 0
        if clicked("NEW_FOLDER", t): sel = 0
        tile(zf, "zip", "gemini-meter-private-main.zip", sel)
        p0 = click_time("ZIP_FILE", 1) + 0.1
        if p0 <= t < p0 + 0.75:
            prog = clamp((t - p0) / 0.6)
            dx, dy = FM.x + 300, FM.y + 380
            rr(d, [dx, dy, dx + 340, dy + 78], 10, fill=WHITE, outline=LINE, width=1)
            text(d, (dx + 20, dy + 24), "展開しています", 14, True, INK, "lm")
            rr(d, [dx + 20, dy + 46, dx + 320, dy + 54], 4, fill=(226, 232, 228))
            rr(d, [dx + 20, dy + 46, dx + 20 + max(8, 300 * prog), dy + 54], 4, fill=GREEN)
        if t >= p0 + 0.6:
            sel2 = clamp((t - click_time("NEW_FOLDER")) / 0.15) if clicked("NEW_FOLDER", t) else 0
            tile(T["NEW_FOLDER"], "dir", "gemini-meter-private-main", sel2)
    else:
        u = ease_out((t - click_time("NEW_FOLDER", 1) - 0.1) / 0.3)
        hl = clamp((t - (ARRIVE["FM_EXT"] - 0.2)) / 0.3)
        items = [("extension", "dir"), ("userscript", "dir"), ("docs", "dir"), ("README.md", "file")]
        base = T["FM_EXT"]
        for i, (nm, kind) in enumerate(items):
            r = R(base.x + i * 160, base.y + int(round((1 - u) * 10)), base.w, base.h)
            tile(r, kind, nm, hl if nm == "extension" else 0)
        if hl > 0:
            text(d, (base.x, base.y + base.h + 40), "この extension フォルダを Chrome に読み込みます",
                 17, True, mix(WHITE, GREEN_D, hl), "lm")

def scene_extensions(img, d, t, picker_t=None):
    om_t = click_time("OMNIBOX")
    url = "chrome://extensions"
    type_start, type_end, load_t = om_t + 0.05, om_t + 0.8, om_t + 0.9
    if t < load_t and picker_t is None:
        if t < om_t:
            browser(d, "新しいタブ", "")
            text(d, (T["OMNIBOX"].x + 20, T["OMNIBOX"].c[1]), "検索またはURLを入力", 15, False, MUTED, "lm")
        else:
            n = int(len(url) * clamp((t - type_start) / (type_end - type_start)))
            browser(d, "新しいタブ", "", typed=url[:n], focus=True)
        text(d, (BX + BW / 2, 380), "新しいタブ", 22, False, (190, 198, 192), "mm")
        return
    browser(d, "拡張機能", url)
    for i in range(3):
        d.line([BX + 24, 162 + i * 7, BX + 42, 162 + i * 7], fill=SUB, width=2)
    text(d, (BX + 60, 170), "拡張機能", 20, True, INK, "lm")
    rr(d, [BX + BW / 2 - 200, 152, BX + BW / 2 + 200, 188], 18, fill=OMNI)
    text(d, (BX + BW / 2 - 176, 170), "拡張機能を検索", 14, False, MUTED, "lm")
    dt = T["DEV_TOGGLE"]
    text(d, (dt.x - 14, dt.c[1]), "デベロッパー モード", 14, False, INK, "rm")
    tc = click_time("DEV_TOGGLE")
    on_u = ease_io((t - tc) / 0.25) if t >= tc else 0.0
    toggle(d, dt, on_u)
    d.line([BX + 1, 198, BX + BW - 1, 198], fill=LINE, width=1)
    if t >= tc + 0.25:
        u = ease_out((t - tc - 0.25) / 0.3)
        lb = T["LOAD_BTN"]
        lc = click_time("LOAD_BTN")
        hov = clamp((t - (lc - 0.5)) / 0.3) if picker_t is None else 0
        pressed = lc <= t < lc + 0.15
        btns = [(lb, "パッケージ化されていない拡張機能を読み込む"),
                (R(BX + 380, 212, 200, 38), "拡張機能をパッケージ化"),
                (R(BX + 596, 212, 80, 38), "更新")]
        for r, lab in btns:
            fill = mix(WHITE, (232, 240, 254), hov if r is lb else 0)
            if r is lb and pressed: fill = (210, 227, 252)
            rr(d, r.box, 8, fill=fill, outline=mix(WHITE, LINE, u), width=1)
            text(d, r.c, lab, 14, True, mix(WHITE, CHROME_BLUE, u), "mm")
    if picker_t is not None and picker_t >= click_time("PICK_SELECT") + 0.3:
        u = ease_out((picker_t - click_time("PICK_SELECT") - 0.3) / 0.35)
        c = T["EXT_CARD"]
        oy = int(round((1 - u) * 12))
        rr(d, [c.x, c.y + oy, c.x + c.w, c.y + c.h + oy], 10, fill=WHITE, outline=mix(WHITE, LINE, u), width=1)
        if u > 0.3:
            rr(d, [c.x + 20, c.y + 22 + oy, c.x + 68, c.y + 70 + oy], 12, fill=GREEN)
            leaf_logo(d, c.x + 44, c.y + 46 + oy, 34, WHITE)
            text(d, (c.x + 84, c.y + 36 + oy), "Gemini電力メーター", 17, True, INK, "lm")
            text(d, (c.x + 84, c.y + 62 + oy), "Geminiの電力の目安をバッジで表示", 13, False, SUB, "lm")
            d.line([c.x + 1, c.y + 112 + oy, c.x + c.w - 1, c.y + 112 + oy], fill=LINE, width=1)
            text(d, (c.x + 24, c.y + 140 + oy), "詳細", 14, True, CHROME_BLUE, "lm")
            text(d, (c.x + 84, c.y + 140 + oy), "削除", 14, True, CHROME_BLUE, "lm")
            toggle(d, R(c.x + c.w - 64, c.y + 128 + oy, 44, 24), 1.0)

def scene_picker(img, d, t):
    scene_extensions(img, d, t, picker_t=t)
    if t >= click_time("PICK_SELECT") + 0.2:
        return
    open_t = click_time("LOAD_BTN") + 0.15
    u = ease_out((t - open_t) / 0.25)
    ov = Image.new("RGB", (W, STAGE), (20, 30, 24))
    img.paste(Image.blend(img.crop((0, 0, W, STAGE)), ov, 0.28 * u), (0, 0))
    d = ImageDraw.Draw(img)
    oy = int(round((1 - u) * 14))
    p = R(PK.x, PK.y + oy, PK.w, PK.h)
    rr(d, p.box, 12, fill=WHITE, outline=LINE, width=1)
    d.rounded_rectangle([p.x, p.y, p.x + p.w, p.y + 42], radius=12, fill=(236, 240, 237))
    d.rectangle([p.x, p.y + 30, p.x + p.w, p.y + 42], fill=(236, 240, 237))
    text(d, (p.x + 20, p.y + 21), "フォルダーを選択", 15, True, INK, "lm")
    d.line([p.x + p.w - 36, p.y + 15, p.x + p.w - 24, p.y + 27], fill=SUB, width=2)
    d.line([p.x + p.w - 36, p.y + 27, p.x + p.w - 24, p.y + 15], fill=SUB, width=2)
    rr(d, [p.x + 16, p.y + 50, p.x + p.w - 16, p.y + 78], 6, fill=OMNI)
    text(d, (p.x + 30, p.y + 64), "ダウンロード  >  gemini-meter-private-main", 14, False, SUB, "lm")
    text(d, (p.x + 30, p.y + 98), "名前", 13, False, MUTED, "lm")
    d.line([p.x + 16, p.y + 112, p.x + p.w - 16, p.y + 112], fill=LINE, width=1)
    pe = T["PICK_EXT"]
    sel = clamp((t - click_time("PICK_EXT")) / 0.15) if clicked("PICK_EXT", t) else 0
    # hover: fades in while the pointer approaches, full row highlighted before the click
    hov = clamp((t - (click_time("PICK_EXT") - 0.6)) / 0.3)
    rows = [("docs", "dir"), ("extension", "dir"), ("userscript", "dir"), ("README.md", "file")]
    for i, (nm, kind) in enumerate(rows):
        # row i=1 ("extension") sits exactly on its target rect PICK_EXT
        r = R(pe.x, pe.y + (i - 1) * pe.h + oy, pe.w, pe.h)
        if nm == "extension" and (hov > 0 or sel > 0):
            hover_fill = mix(WHITE, (240, 246, 242), hov)
            fill = mix(hover_fill, LEAF_SOFT, sel)
            outline = mix(mix(WHITE, (170, 200, 180), hov), GREEN, sel)
            rr(d, r.box, 6, fill=fill, outline=outline, width=2)
        if kind == "dir": folder_icon(d, r.x + 30, r.c[1] + 2, 0.32)
        else: file_icon(d, r.x + 30, r.c[1], 0.32)
        text(d, (r.x + 56, r.c[1]), nm, 15, nm == "extension" and sel > 0.5,
             MUTED if kind == "file" else INK, "lm")
    fy = PK.y + 312 + oy
    text(d, (p.x + 30, fy + 16), "フォルダー:", 14, False, SUB, "lm")
    rr(d, [p.x + 120, fy, p.x + p.w - 16, fy + 32], 6, outline=LINE, width=1)
    if sel > 0.5:
        text(d, (p.x + 134, fy + 16), "extension", 14, False, INK, "lm")
    ps = T["PICK_SELECT"]
    sb = R(ps.x, ps.y + oy, ps.w, ps.h)
    pressed = click_time("PICK_SELECT") <= t
    rr(d, sb.box, 8, fill=GREEN_D if pressed else (GREEN if sel > 0.5 else (200, 208, 202)))
    text(d, sb.c, "選択", 15, True, WHITE, "mm")
    cr = R(ps.x - 132, ps.y + oy, 120, 40)
    rr(d, cr.box, 8, fill=WHITE, outline=LINE, width=1)
    text(d, cr.c, "キャンセル", 15, False, INK, "mm")

BADGE_IMG = Image.open(BADGE_SRC).convert("RGB").crop(BADGE_CROP)
def paste_round(img, src, r, radius):
    im = src.resize((r.w, r.h), Image.LANCZOS)
    mask = Image.new("L", (r.w, r.h), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, r.w - 1, r.h - 1], radius=radius, fill=255)
    img.paste(im, (r.x, r.y), mask)

def scene_gemini(img, d, t):
    browser(d, "Gemini", "gemini.google.com/app")
    d.rectangle([BX + 1, CT, BX + 64, CB - 1], fill=(247, 249, 247))
    for i in range(3):
        d.line([BX + 22, CT + 26 + i * 7, BX + 42, CT + 26 + i * 7], fill=SUB, width=2)
    text(d, (BX + 88, CT + 30), "Gemini", 22, True, INK, "lm")
    text(d, (BX + BW / 2 + 30, 360), "こんにちは", 34, True, (66, 84, 72), "mm")
    rr(d, [BX + 200, 520, BX + BW - 160, 578], 29, fill=OMNI)
    text(d, (BX + 232, 549), "Gemini に相談", 16, False, MUTED, "lm")
    b = T["BADGE"]
    text(d, (b.x + 14, b.y - 12), "バッジ実物（スマホ実機）", 13, False, SUB, "lm")
    paste_round(img, BADGE_IMG, b, b.h // 2)
    d = ImageDraw.Draw(img)
    bc = click_time("BADGE")
    if t < bc + 0.3:
        highlight(d, b, clamp((t - (bc - 0.6)) / 0.3), pad=4, radius=b.h // 2 + 4)
    if t >= bc + 0.1:
        u = ease_out((t - bc - 0.1) / 0.3)
        oy = int(round((1 - u) * -10))
        p = R(PANEL.x, PANEL.y + oy, PANEL.w, PANEL.h)
        rr(d, [p.x + 2, p.y + 4, p.x + p.w + 2, p.y + p.h + 4], 18, fill=(226, 232, 228))
        rr(d, p.box, 18, fill=WHITE, outline=LINE, width=1)
        rr(d, [p.x + 24, p.y + 22, p.x + 56, p.y + 54], 9, fill=GREEN)
        leaf_logo(d, p.x + 40, p.y + 38, 24, WHITE)
        text(d, (p.x + 68, p.y + 38), "電力メーター", 16, True, SUB, "lm")
        text(d, (p.x + 24, p.y + 92), "文字数だけを数えます", 22, True, INK, "lm")
        text(d, (p.x + 24, p.y + 132), "質問や回答の本文は", 16, False, SUB, "lm")
        text(d, (p.x + 24, p.y + 158), "保存も送信もしません", 16, False, SUB, "lm")
        cn = T["CONSENT"]
        c = R(cn.x, cn.y + oy, cn.w, cn.h)
        ct = click_time("CONSENT")
        done = clamp((t - ct - 0.1) / 0.3) if t >= ct + 0.1 else 0
        if done <= 0:
            rr(d, c.box, 14, fill=GREEN_D if ct <= t else GREEN)
            text(d, c.c, "同意してくわしい推定を使う", 17, True, WHITE, "mm")
        else:
            rr(d, c.box, 14, fill=mix(GREEN, LEAF_SOFT, done), outline=GREEN, width=2)
            label = "計測スタート"
            lw = tw(d, label, 18, True)
            x0 = c.c[0] - (lw + 30) / 2
            d.ellipse([x0, c.c[1] - 11, x0 + 22, c.c[1] + 11], fill=GREEN)
            check(d, x0 + 11, c.c[1] + 1, 12, WHITE, 2)
            text(d, (x0 + 30, c.c[1]), label, 18, True, mix(GREEN, GREEN_D, done), "lm")

SCENE_FN = {"github": scene_github, "files": scene_files, "extensions": scene_extensions,
            "picker": scene_picker, "gemini": scene_gemini}

def scene_at(t):
    idx = 0
    for i, (s, _n, _st) in enumerate(SCENES):
        if t >= s: idx = i
    return idx

def render_stage(idx, t):
    img = Image.new("RGB", (W, H), BG)
    SCENE_FN[SCENES[idx][1]](img, ImageDraw.Draw(img), t)
    return img

# ---------- step indicator + caption ----------
def draw_steps(d, t):
    idx = scene_at(t)
    cur, all_done = SCENES[idx][2], t >= ALL_DONE
    u = ease_out((t - SCENES[idx][0]) / 0.35) if idx > 0 else 1.0
    widths = [12 + 24 + 8 + tw(d, s, 15, True) + 16 for s in STEPS]
    gap = 26
    x = W / 2 - (sum(widths) + gap * (len(STEPS) - 1)) / 2
    y0, y1 = 12, 46
    for i, (lab, w) in enumerate(zip(STEPS, widths)):
        done = i < cur or all_done
        if i == cur and not all_done:      # current: green filled
            fill = mix(WHITE, GREEN, u); txt = mix(MUTED, WHITE, u)
            circ, num, outline = WHITE, GREEN, fill
        elif done:                          # done: check
            fill, txt, circ, num, outline = LEAF_SOFT, GREEN_D, GREEN, None, (190, 220, 200)
        else:                               # upcoming: muted
            fill, txt, circ, num, outline = WHITE, MUTED, (196, 204, 199), WHITE, LINE
        rr(d, [x, y0, x + w, y1], 17, fill=fill, outline=outline, width=1)
        cx, cy = x + 24, (y0 + y1) / 2
        d.ellipse([cx - 12, cy - 12, cx + 12, cy + 12], fill=circ)
        if num is None: check(d, cx, cy + 1, 13, WHITE, 2)
        else: text(d, (cx, cy), str(i + 1), 14, True, num, "mm")
        text(d, (cx + 20, cy), lab, 15, True, txt, "lm")
        if i < len(STEPS) - 1:
            d.line([x + w + 6, cy, x + w + gap - 6, cy], fill=GREEN if done else LINE, width=2)
        x += w + gap

def parse_caption(s):
    out, key, buf = [], False, ""
    for ch in s:
        if ch in "[]":
            if buf: out.append((buf, key))
            buf, key = "", ch == "["
        else:
            buf += ch
    if buf: out.append((buf, key))
    return out

def draw_caption(img, t):
    d = ImageDraw.Draw(img)
    d.rectangle([0, STAGE, W, H], fill=BAND)
    idx = max(i for i, (s, _c) in enumerate(CAPTIONS) if t >= s)
    start, cap = CAPTIONS[idx]
    nxt = CAPTIONS[idx + 1][0] if idx + 1 < len(CAPTIONS) else 1e9
    a_in = ease_out((t - start) / 0.35) if start > 0 else 1.0
    a_out = clamp((nxt - t) / 0.15)
    a = min(a_in, a_out)
    y = STAGE + 40 + (1 - a_in) * 14 - (1 - a_out) * 6
    x = 40
    d.rounded_rectangle([x, y - 15, x + 6, y + 15], radius=3, fill=mix(BAND, KEY, a))
    x += 22
    for seg, key in parse_caption(cap):
        text(d, (x, y), seg, 25, True, mix(BAND, KEY if key else WHITE, a), "lm")
        x += tw(d, seg, 25, True)
    assert x < W - 190, f"caption too long: {cap}"
    text(d, (W - 36, STAGE + 40), "Chromeへの入れ方", 17, False, (160, 190, 172), "rm")

def frame(t):
    idx = scene_at(t)
    img = render_stage(idx, t)
    st = SCENES[idx][0]
    if idx > 0 and t < st + 0.25:   # crossfade from the previous scene's last state
        prev = render_stage(idx - 1, st - 1e-3)
        img = Image.blend(prev, img, ease_io((t - st) / 0.25))
    d = ImageDraw.Draw(img)
    draw_steps(d, t)
    x, y = pointer_pos(t)           # exactly one pointer, drawn after any blend
    draw_pointer(d, x, y, t)
    draw_caption(img, t)
    return img

# ---------- self-check: pointer tip on target centre at every click ----------
def verify_clicks():
    rows = []
    for ct, name in CLICKS:
        fi = round(ct * FPS)
        assert abs(fi / FPS - ct) < 1e-6, f"click {name} at {ct}s is not on the frame grid"
        cx, cy = T[name].c
        for k in range(int(RIPPLE * FPS)):   # tip stays on centre for every ripple frame
            px, py = pointer_pos((fi + k) / FPS)
            assert abs(px - cx) < 1e-6 and abs(py - cy) < 1e-6, (name, (fi + k) / FPS, px, py, cx, cy)
        rows.append((ct, fi, name, cx, cy))
    return rows

def write_targets(rows):
    lines = ["# install-chrome.gif click targets (canvas 1160x720, stage y<640, 20fps)",
             "# name: rect(x,y,w,h) -> centre (x+w/2, y+h/2)", ""]
    for n, r in T.items():
        lines.append(f"{n:12s} rect=({r.x},{r.y},{r.w},{r.h})  centre=({r.c[0]:.0f},{r.c[1]:.0f})")
    lines += ["", "# clicks: time  frame  target  pointer-tip-at-frame  centre  delta"]
    for ct, fi, n, cx, cy in rows:
        px, py = pointer_pos(fi / FPS)
        lines.append(f"t={ct:5.2f}s frame={fi:3d} {n:12s} tip=({px:.1f},{py:.1f}) "
                     f"centre=({cx:.0f},{cy:.0f}) delta=({px - cx:.2f},{py - cy:.2f})")
    TARGETS_TXT.write_text("\n".join(lines) + "\n", encoding="utf-8")

def make_gif(src_dir):
    for colors in (160, 112, 72):
        pal = src_dir / "palette.png"
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-framerate", str(FPS), "-i", str(src_dir / "f%04d.png"),
                        "-vf", f"palettegen=max_colors={colors}:stats_mode=diff", str(pal)], check=True)
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-framerate", str(FPS), "-i", str(src_dir / "f%04d.png"),
                        "-i", str(pal), "-lavfi",
                        "[0:v][1:v]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle",
                        "-loop", "0", str(OUT)], check=True)
        if OUT.stat().st_size <= MAX_BYTES:
            return colors
    raise SystemExit(f"GIF too large: {OUT.stat().st_size} bytes")

def build(frames_dir=None):
    rows = verify_clicks()
    n = int(round(DUR * FPS))
    tmp = Path(tempfile.mkdtemp(prefix="chrome-gif-"))
    try:
        for i in range(n):
            frame(i / FPS).save(tmp / f"f{i:04d}.png")
        colors = make_gif(tmp)
        if frames_dir:
            fd = Path(frames_dir); fd.mkdir(parents=True, exist_ok=True)
            picks = {fi: f"click_{fi:03d}_{nm}" for _ct, fi, nm, _x, _y in rows}
            ends = [s for s, _n, _i in SCENES[1:]] + [DUR]
            for (s, nm, _i), e in zip(SCENES, ends):
                picks.setdefault(int(round((s + e) / 2 * FPS)), f"mid_{nm}")
            picks.setdefault(n - 1, "end")
            for fi, label in sorted(picks.items()):
                shutil.copy(tmp / f"f{fi:04d}.png", fd / f"{label}.png")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    write_targets(rows)
    print(f"{OUT}: {n} frames, {DUR}s @ {FPS}fps, {colors} colours, {OUT.stat().st_size / 1024:.0f} KB")
    print(f"{TARGETS_TXT}: {len(T)} targets, {len(rows)} clicks verified (tip == centre)")

if __name__ == "__main__":
    fdir = sys.argv[sys.argv.index("--frames") + 1] if "--frames" in sys.argv else None
    build(fdir)
