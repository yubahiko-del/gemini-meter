#!/usr/bin/env python3
"""README用GIF 3本の共通部品（設計書 20261219_gemini-power-meter_readme-gif-design.md 3章・6章）。

- 25fps（コマの待ち時間 4/100秒）。静止は直前コマの表示時間に畳む（4csの倍数のまま）。
- 背景: #F8FAF9→#ECF1EE の斜めグラデーション＋右上に #E6F2EC のにじみ（最大50%）。全場面共通。
- 文字 #1E2A24、注記 #5B6B63、影 #1F3A2C 不透明度14%。黄色・信号色は使わない。
- 字幕: 下中央の白ピル（不透明度92%）、28px、高さ52、角丸26、左右余白24、下から32px。
- イージング: 入場 cubic-bezier(.22,1,.36,1)、カメラ (.65,0,.35,1)、消える ease-in。
- ロゴ: 拡張機能のバッジと同じ「葉＋稲妻」SVG（extension/content.js の LEAF_PATH と稲妻）を
  製品色の角丸タイルに白線で描く。extension/icon128.png は黄色地の稲妻だけで、
  設計の配色（黄色なし）と「葉＋稲妻」に合わないため使わない。
- GIF化: ffmpeg palettegen(256色) → paletteuse(sierra2_4a, diff_mode=rectangle)。
  書き出し後に各コマの待ち時間を「保持コマ数×4cs」で上書きし、読み戻して検証する。
"""
import math
import re
import shutil
import subprocess
from functools import lru_cache
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent
REPO = ROOT.parents[1]
FPS = 25
CS = 100 // FPS                       # 1コマ 4/100秒
assert 100 % FPS == 0

# ---- 色（設計書 3.4） ----
BG0 = (0xF8, 0xFA, 0xF9)
BG1 = (0xEC, 0xF1, 0xEE)
GLOW = (0xE6, 0xF2, 0xEC)
INK = (0x1E, 0x2A, 0x24)
SUB = (0x5B, 0x6B, 0x63)
WHITE = (255, 255, 255)
CHECK = (0x1F, 0x5C, 0x3C)            # チェックの印（バッジの濃い緑）
SHADOW = (0x1F, 0x3A, 0x2C)
SHADOW_A = 0.14
PRODUCT = (0x1F, 0x6E, 0x46)          # バッジの緑（content.js --accent）
LINE = (0xDC, 0xE5, 0xDF)

FONT_R = "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"
FONT_B = "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc"
# 環境にある Noto Sans CJK は Regular と Bold だけ。設計の「中太」は、
# GIF減色で細字がかすれないよう Bold で代用する。


@lru_cache(maxsize=None)
def font(size, bold=True):
    return ImageFont.truetype(FONT_B if bold else FONT_R, size)


# ---- イージング（設計書 3.7） ----
def bezier(x1, y1, x2, y2):
    def bx(u):
        return 3 * (1 - u) ** 2 * u * x1 + 3 * (1 - u) * u * u * x2 + u ** 3

    def by(u):
        return 3 * (1 - u) ** 2 * u * y1 + 3 * (1 - u) * u * u * y2 + u ** 3

    def f(t):
        t = min(1.0, max(0.0, t))
        lo, hi = 0.0, 1.0
        for _ in range(40):
            mid = (lo + hi) / 2
            if bx(mid) < t:
                lo = mid
            else:
                hi = mid
        return by((lo + hi) / 2)
    return f


ENTER = bezier(0.22, 1, 0.36, 1)      # 素早く出てゆっくり止まる
CAM = bezier(0.65, 0, 0.35, 1)        # ゆっくり始まりゆっくり止まる
EASE_IN = bezier(0.42, 0, 1, 1)
EASE_OUT = bezier(0, 0, 0.58, 1)


def prog(t, t0, dur):
    if dur <= 0:
        return 1.0 if t >= t0 else 0.0
    return min(1.0, max(0.0, (t - t0) / dur))


def enter(t, t0, dur=0.4, rise=12):
    """入場: (不透明度, 下からのずれpx)。"""
    p = ENTER(prog(t, t0, dur))
    return p, rise * (1 - p)


def mix(a, b, k):
    return tuple(round(a[i] + (b[i] - a[i]) * k) for i in range(3))


# ---- 背景 ----
@lru_cache(maxsize=None)
def background(w, h):
    """全場面共通の背景（RGBA）。色差は各チャンネル16段階以内。"""
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    t = (x / (w - 1) + y / (h - 1)) / 2
    c0, c1, g = (np.array(v, np.float32) for v in (BG0, BG1, GLOW))
    img = c0[None, None, :] * (1 - t[..., None]) + c1[None, None, :] * t[..., None]
    d = np.sqrt((x - w) ** 2 + y ** 2) / (w / 2)       # 右上の角から、半径=横幅の半分
    k = 0.5 * np.clip(1 - d, 0, 1) ** 1.5
    img = img * (1 - k[..., None]) + g[None, None, :] * k[..., None]
    arr = np.dstack([np.round(img).astype(np.uint8), np.full((h, w), 255, np.uint8)])
    return Image.fromarray(arr, "RGBA")


def new_canvas(w, h):
    return background(w, h).copy()


# ---- 合成 ----
def with_alpha(sprite, k):
    if k >= 0.999:
        return sprite
    out = sprite.copy()
    out.putalpha(sprite.getchannel("A").point(lambda v: int(v * k + 0.5)))
    return out


def blit(canvas, sprite, x, y, k=1.0):
    """sprite(RGBA) を左上 (x, y) に不透明度 k で重ねる。はみ出しは切る。"""
    if k <= 0.001:
        return
    sp = with_alpha(sprite, k)
    x, y = int(round(x)), int(round(y))
    x0, y0 = max(x, 0), max(y, 0)
    x1, y1 = min(x + sp.width, canvas.width), min(y + sp.height, canvas.height)
    if x1 <= x0 or y1 <= y0:
        return
    canvas.alpha_composite(sp.crop((x0 - x, y0 - y, x1 - x, y1 - y)), (x0, y0))


@lru_cache(maxsize=None)
def shadow_sprite(w, h, radius, blur=16, alpha=SHADOW_A):
    """角丸の影。戻り値 (sprite, pad)。sprite の (pad, pad) が影の元矩形の左上。"""
    pad = blur * 3
    m = Image.new("L", (w + 2 * pad, h + 2 * pad), 0)
    ImageDraw.Draw(m).rounded_rectangle([pad, pad, pad + w - 1, pad + h - 1],
                                        radius=radius, fill=int(255 * alpha))
    m = m.filter(ImageFilter.GaussianBlur(blur))
    sp = Image.new("RGBA", m.size, SHADOW + (0,))
    sp.putalpha(m)
    return sp, pad


def draw_shadow(canvas, box, radius, k=1.0, blur=16, dy=8):
    x0, y0, x1, y1 = [int(round(v)) for v in box]
    sp, pad = shadow_sprite(x1 - x0, y1 - y0, radius, blur)
    blit(canvas, sp, x0 - pad, y0 - pad + dy, k)


@lru_cache(maxsize=None)
def text_sprite(text, size, color=INK, bold=True):
    """文字だけの RGBA。左に2pxの余白、縦は文字の中央が sprite の中央。"""
    f = font(size, bold)
    r = f.getlength(text)
    w, h = int(math.ceil(r)) + 6, int(math.ceil(size * 1.6))
    m = Image.new("L", (w, h), 0)
    ImageDraw.Draw(m).text((2, h / 2), text, font=f, fill=255, anchor="lm")
    sp = Image.new("RGBA", (w, h), color + (0,))
    sp.putalpha(m)
    return sp


def text_width(text, size, bold=True):
    return font(size, bold).getlength(text)


def blit_text(canvas, text, size, x, y, color=INK, bold=True, k=1.0, anchor="l"):
    """y は文字の縦中央。anchor: l/m/r（横）。"""
    sp = text_sprite(text, size, color, bold)
    tw = text_width(text, size, bold)
    if anchor == "m":
        x -= tw / 2
    elif anchor == "r":
        x -= tw
    blit(canvas, sp, x - 2, y - sp.height / 2, k)


# ---- 字幕のピル（3.5・3.6・3.7） ----
CAP_H, CAP_R, CAP_PAD, CAP_BOTTOM, CAP_SIZE = 52, 26, 24, 32, 28


@lru_cache(maxsize=None)
def caption_sprite(text):
    tw = text_width(text, CAP_SIZE)
    w = int(math.ceil(tw)) + 2 * CAP_PAD
    sh, pad = shadow_sprite(w, CAP_H, CAP_R, blur=10)
    sp = Image.new("RGBA", sh.size, (0, 0, 0, 0))
    sp.alpha_composite(sh, (0, 6))
    pill = Image.new("RGBA", sh.size, (0, 0, 0, 0))
    ImageDraw.Draw(pill).rounded_rectangle([pad, pad, pad + w - 1, pad + CAP_H - 1], radius=CAP_R,
                                           fill=WHITE + (round(255 * 0.92),))
    sp.alpha_composite(pill)
    ts = text_sprite(text, CAP_SIZE, INK, True)
    sp.alpha_composite(ts, (pad + CAP_PAD - 2, pad + (CAP_H - ts.height) // 2))
    return sp, pad, w


class Captions:
    """[(開始秒, 終了秒, 文)]。出る300ms（下から6px・ENTER）、消える200ms（ease-in）。"""

    def __init__(self, items, w, h):
        self.items, self.w, self.h = items, w, h
        for (a0, a1, _), (b0, b1, _) in zip(items, items[1:]):
            assert a1 <= b0 + 1e-9, "字幕が重なっている"
        for a0, a1, text in items:
            assert len(text) <= 22, f"字幕が長い: {text}"
            assert a1 - a0 >= 2.0 - 1e-9, f"字幕の表示が2秒未満: {text} {a1 - a0:.2f}s"
            assert text_width(text, CAP_SIZE) + 2 * CAP_PAD <= w - 112, f"字幕が画面幅を超える: {text}"

    def box(self, text):
        sp, pad, pw = caption_sprite(text)
        x = (self.w - pw) / 2
        y = self.h - CAP_BOTTOM - CAP_H
        return x, y, x + pw, y + CAP_H

    def draw(self, canvas, t):
        for t0, t1, text in self.items:
            if not (t0 <= t < t1):
                continue
            sp, pad, pw = caption_sprite(text)
            a_in, dy = enter(t, t0, 0.3, 6)
            a_out = 1 - EASE_IN(prog(t, t1 - 0.2, 0.2))
            x0, y0, _, _ = self.box(text)
            blit(canvas, sp, x0 - pad, y0 - pad + dy, a_in * a_out)
            return text
        return None


# ---- ロゴ（葉＋稲妻、content.js と同じパス） ----
LEAF_PATH = "M12 21c-4.5-1.2-7-4.6-7-9.5C5 6 8.5 3.2 13 3c3.4-.2 6 1.4 6 1.4S18.6 8 17 11.5C15.3 15.2 13.5 18 12 21z"
BOLT_PATH = "M13.2 6.5 9.8 12h2.6l-1.6 5.5 4.4-6.2h-2.7l1.7-4.8z"


def svg_polylines(d, steps=24):
    toks = re.findall(r"[MmCcSsLlHhVvZz]|-?(?:\d+\.?\d*|\.\d+)", d)
    i, cmd = 0, None
    cur = (0.0, 0.0)
    start = cur
    last_c2 = None
    lines, pts = [], []

    def num():
        nonlocal i
        v = float(toks[i])
        i += 1
        return v

    def cubic(p0, p1, p2, p3):
        for k in range(1, steps + 1):
            u = k / steps
            a, b, c, e = (1 - u) ** 3, 3 * (1 - u) ** 2 * u, 3 * (1 - u) * u * u, u ** 3
            pts.append((a * p0[0] + b * p1[0] + c * p2[0] + e * p3[0],
                        a * p0[1] + b * p1[1] + c * p2[1] + e * p3[1]))
    while i < len(toks):
        if re.match(r"[A-Za-z]", toks[i]):
            cmd = toks[i]
            i += 1
            if cmd in "Zz":
                pts.append(start)
                lines.append(pts)
                pts, cur, last_c2 = [], start, None
                continue
        rel = cmd.islower()
        C = cmd.upper()
        ox, oy = cur if rel else (0.0, 0.0)
        if C == "M":
            cur = (ox + num(), oy + num())
            start = cur
            if pts:
                lines.append(pts)
            pts = [cur]
            cmd = "l" if rel else "L"
            last_c2 = None
        elif C == "L":
            cur = (ox + num(), oy + num())
            pts.append(cur)
            last_c2 = None
        elif C == "H":
            cur = ((cur[0] if rel else 0) + num(), cur[1])
            pts.append(cur)
            last_c2 = None
        elif C == "C":
            p1 = (ox + num(), oy + num()); p2 = (ox + num(), oy + num()); p3 = (ox + num(), oy + num())
            cubic(cur, p1, p2, p3)
            last_c2, cur = p2, p3
        elif C == "S":
            p1 = (2 * cur[0] - last_c2[0], 2 * cur[1] - last_c2[1]) if last_c2 else cur
            p2 = (ox + num(), oy + num()); p3 = (ox + num(), oy + num())
            cubic(cur, p1, p2, p3)
            last_c2, cur = p2, p3
        else:
            raise ValueError(C)
    if pts:
        lines.append(pts)
    return lines


@lru_cache(maxsize=None)
def logo_sprite(size, tile=PRODUCT, stroke=WHITE):
    """角丸タイル＋白線の葉と稲妻（バッジのロゴと同じ形・線の太さ1.8/24）。"""
    k = 4
    S = size * k
    im = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([0, 0, S - 1, S - 1], radius=int(S * 0.24), fill=tile + (255,))
    inner = S * 0.72
    off = (S - inner) / 2
    sc = inner / 24
    wpx = max(1, int(round(1.8 * sc)))
    for path in (LEAF_PATH, BOLT_PATH):
        for pl in svg_polylines(path):
            xy = [(off + x * sc, off + y * sc) for x, y in pl]
            d.line(xy, fill=stroke + (255,), width=wpx, joint="curve")
            for x, y in xy:
                d.ellipse([x - wpx / 2, y - wpx / 2, x + wpx / 2, y + wpx / 2], fill=stroke + (255,))
    return im.resize((size, size), Image.LANCZOS)


@lru_cache(maxsize=None)
def brand_pill(text="Gemini電力メーター", size=22):
    """タイトルの小ピル: 白地＋小さなロゴ＋製品名。戻り値 (sprite, pad, w, h)。"""
    lg = logo_sprite(30)
    tw = int(math.ceil(text_width(text, size)))
    w, h = 8 + 30 + 10 + tw + 18, 44
    sh, pad = shadow_sprite(w, h, h // 2, blur=8)
    sp = Image.new("RGBA", sh.size, (0, 0, 0, 0))
    sp.alpha_composite(sh, (0, 4))
    pill = Image.new("RGBA", sh.size, (0, 0, 0, 0))
    ImageDraw.Draw(pill).rounded_rectangle([pad, pad, pad + w - 1, pad + h - 1], radius=h // 2,
                                           fill=WHITE + (255,))
    sp.alpha_composite(pill)
    sp.alpha_composite(lg, (pad + 8, pad + 7))
    ts = text_sprite(text, size, INK, True)
    sp.alpha_composite(ts, (pad + 48 - 2, pad + (h - ts.height) // 2))
    return sp, pad, w, h


# ---- ロゴのアウトロ（6章） ----
TAGLINE = "Geminiの推定消費電力を、その場で。"


def outro_layout(w, h):
    lg = 96
    name_w = text_width("Gemini電力メーター", 48)
    tag_w = text_width(TAGLINE, 24, False)
    gw = lg + 28 + max(name_w, tag_w)
    x0 = (w - gw) / 2
    cy = h / 2 - 24
    return dict(logo=(x0, cy - lg / 2, lg), text_x=x0 + lg + 28, name_y=cy - 18, tag_y=cy + 30,
                note_y=h - 72)


def draw_outro(canvas, tl, dur, extra=None, compact=False):
    """アウトロのロゴ・名前・注記を描く。tl=アウトロ開始からの秒、dur=アウトロの長さ。
    部品のフェードアウト（最初の0.2秒）と、最後0.6秒のタイトル入場は呼び出し側が描く。
    compact=True は導入2本用（2.5秒に詰める）。"""
    w, h = canvas.size
    L = outro_layout(w, h)
    if compact:
        t_logo, t_text, t_note = 0.2, 0.45, 0.8
    else:
        t_logo, t_text, t_note = 0.4, 0.8, 1.4
    # 最後の0.6秒: 最初の0.15秒でロゴと文字が消え、タイトルの部品と入れ替わる
    out = 1 - EASE_IN(prog(tl, dur - 0.6, 0.15))
    if out <= 0:
        return
    x, y, s = L["logo"]
    p = ENTER(prog(tl, t_logo, 0.4))
    if p > 0:
        sz = max(8, int(round(s * (0.92 + 0.08 * p))))
        sp = logo_sprite(sz)
        blit(canvas, sp, x + (s - sz) / 2, y + (s - sz) / 2, p * out)
    for j, (text, size, bold, color, yy) in enumerate([
            ("Gemini電力メーター", 48, True, INK, L["name_y"]),
            (TAGLINE, 24, False, SUB, L["tag_y"])]):
        p = ENTER(prog(tl, t_text + 0.12 * j, 0.4))
        if p > 0:
            blit_text(canvas, text, size, L["text_x"] - 16 * (1 - p), yy, color, bold, p * out)
    p = EASE_OUT(prog(tl, t_note, 0.4))
    if p > 0:
        lines = ([extra] if extra else []) + ["数値はすべて推定値です"]
        for j, text in enumerate(lines):
            yy = L["note_y"] - 34 * (len(lines) - 1 - j)
            last = j == len(lines) - 1
            blit_text(canvas, text, 20 if last else 22, w / 2, yy, SUB, not last, p * out, "m")


# ---- 押す・タップの表現（3.7） ----
@lru_cache(maxsize=None)
def ring_sprite(diam, width, color, alpha, fill_alpha=0):
    k = 4
    R = int(math.ceil(diam / 2 + width)) + 2
    big = Image.new("RGBA", (2 * R * k, 2 * R * k), (0, 0, 0, 0))
    d = ImageDraw.Draw(big)
    c = R * k
    r = diam / 2 * k
    if fill_alpha:
        d.ellipse([c - r, c - r, c + r, c + r], fill=color + (int(fill_alpha),))
    if alpha:
        d.ellipse([c - r, c - r, c + r, c + r], outline=color + (int(alpha),), width=max(1, int(width * k)))
    return big.resize((2 * R, 2 * R), Image.LANCZOS), R


def draw_ring(canvas, cx, cy, diam, width, color, alpha, fill_alpha=0):
    """輪（中心 cx, cy）。小数位置は1/2px単位まで丸める（スプライトの使い回し）。"""
    diam = round(diam * 2) / 2
    sp, R = ring_sprite(diam, width, color, int(alpha) // 4 * 4, int(fill_alpha) // 4 * 4)
    fx, fy = cx - math.floor(cx), cy - math.floor(cy)
    if fx > 0.01 or fy > 0.01:
        sp = sp.transform(sp.size, Image.AFFINE, (1, 0, -fx, 0, 1, -fy), resample=Image.BILINEAR)
    blit(canvas, sp, math.floor(cx) - R, math.floor(cy) - R)


TAP_DOT = 30          # 指の丸（移動中）の直径。56pxだとiPhone画面の操作対象を隠すため小さくする
TAP_RING = 56         # タップした位置に出る輪の直径（設計 3.7）


def draw_touch(canvas, cx, cy, since_tap=None, k=1.0, tap_xy=None):
    """iPhone用ポインター。白35%の丸＋2pxの白い縁（暗い背景でも明るい背景でも見えるよう外側に薄い暗線1px）。
    タップ: 120msで85%に縮んで戻り、押した位置に直径56pxまで広がる輪が出て300msで消える。"""
    if k <= 0:
        return
    s = 1.0
    if since_tap is not None and 0 <= since_tap < 0.24:
        s = 1 - 0.15 * (1 - abs(since_tap - 0.12) / 0.12)
    if since_tap is not None and 0 <= since_tap < 0.3:
        u = EASE_OUT(since_tap / 0.3)
        rx, ry = tap_xy if tap_xy else (cx, cy)
        diam = TAP_DOT + (TAP_RING - TAP_DOT) * u
        draw_ring(canvas, rx, ry, diam, 2, WHITE, 235 * (1 - u) * k)
        draw_ring(canvas, rx, ry, diam + 3, 1, INK, 110 * (1 - u) * k)
    d = TAP_DOT * s
    draw_ring(canvas, cx, cy, d + 3, 1, INK, 140 * k)
    draw_ring(canvas, cx, cy, d, 2, WHITE, 245 * k, 90 * k)


# ---- フレーム収集とGIF書き出し ----
class FrameSink:
    """同じ絵が続いたら直前コマの保持数を増やす（静止の畳み込み）。"""

    def __init__(self, work):
        self.work = Path(work)
        if self.work.exists():
            shutil.rmtree(self.work)
        (self.work / "f").mkdir(parents=True)
        self.groups = []         # [path, 保持コマ数]
        self.prev = None
        self.n = 0

    def add(self, img):
        arr = np.asarray(img.convert("RGB"))
        self.n += 1
        if self.prev is not None and np.array_equal(arr, self.prev):
            self.groups[-1][1] += 1
            return
        p = self.work / "f" / f"{len(self.groups):05d}.png"
        Image.fromarray(arr).save(p, compress_level=1)
        self.groups.append([p, 1])
        self.prev = arr


def _palette_fill(pal_path, keep_colors):
    """palettegen の重複エントリを、欠けている平らなUI色で埋める（既存色は追い出さない）。"""
    im = Image.open(pal_path).convert("RGB")
    px = list(im.getdata())
    seen, dup = set(), []
    for i, c in enumerate(px):
        if c in seen:
            dup.append(i)
        seen.add(c)
    for c in keep_colors:
        if c in seen or not dup:
            continue
        px[dup.pop(0)] = c
        seen.add(c)
    out = Image.new("RGB", im.size)
    out.putdata(px)
    out.save(pal_path)


def set_gif_delays(path, delays_cs):
    b = bytearray(Path(path).read_bytes())
    assert b[:6] in (b"GIF87a", b"GIF89a")
    i = 13
    if b[10] & 0x80:
        i += 3 * (2 << (b[10] & 7))
    gce = []
    while True:
        t = b[i]
        if t == 0x3B:
            break
        if t == 0x21:
            if b[i + 1] == 0xF9:
                gce.append(i + 4)
            i += 2
            while b[i]:
                i += b[i] + 1
            i += 1
        elif t == 0x2C:
            pk = b[i + 9]
            i += 10
            if pk & 0x80:
                i += 3 * (2 << (pk & 7))
            i += 1
            while b[i]:
                i += b[i] + 1
            i += 1
        else:
            raise ValueError(f"unexpected GIF block 0x{t:02x} at {i}")
    if len(gce) != len(delays_cs):
        raise RuntimeError(f"GCE {len(gce)} != frames {len(delays_cs)}")
    for pos, cs in zip(gce, delays_cs):
        b[pos:pos + 2] = int(cs).to_bytes(2, "little")
    Path(path).write_bytes(bytes(b))


def gif_info(path):
    im = Image.open(path)
    d = []
    for k in range(im.n_frames):
        im.seek(k)
        d.append(im.info.get("duration", 0))
    return dict(size=im.size, frames=len(d), delays=d, total=sum(d) / 1000,
                mb=Path(path).stat().st_size / 1e6, all40=all(x % 40 == 0 and x > 0 for x in d))


LADDER = [(256, "sierra2_4a"), (256, "none"), (192, "sierra2_4a"), (160, "sierra2_4a")]


def write_gif(sink, out_path, keep_colors=(), soft_mb=12.0, hard_mb=15.0, fixed=None):
    """品質の高い順に試し、soft_mb 以下になった最初の設定を採る。なければ hard_mb 以下で最高品質。
    fixed=(colors, dither, palette.png) を渡すと、その設定とパレットをそのまま使う
    （比較デモのA/B版で、注記以外の画素を完全に同じにするため）。戻り値の info["fixed"] に採用設定。"""
    lst = sink.work / "list.ffconcat"
    with open(lst, "w") as fh:
        fh.write("ffconcat version 1.0\n")
        for p, n in sink.groups:
            fh.write(f"file '{p}'\nduration {n / FPS:.6f}\n")
    delays = [n * CS for _, n in sink.groups]
    tried = []
    chosen = None
    for colors, dither in ([fixed[:2]] if fixed else LADDER):
        pal = sink.work / f"pal_{colors}_{dither}.png"
        tmp = sink.work / f"try_{colors}_{dither}.gif"
        if fixed:
            shutil.copyfile(fixed[2], pal)
        else:
            subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", str(lst),
                            "-vf", f"palettegen=max_colors={colors}:reserve_transparent=0:stats_mode=full",
                            str(pal)], check=True)
            _palette_fill(pal, keep_colors)
        subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", str(lst),
                        "-i", str(pal), "-lavfi",
                        # diff_mode=none: 毎コマ全面を同じ規則で減色する。rectangle だと誤差拡散の模様が
                        # 直前のコマに引きずられ、最後のコマと最初のコマが数階調ずれてループの継ぎ目になる
                        f"[0:v][1:v]paletteuse=dither={dither}:diff_mode=none",
                        "-fps_mode", "passthrough", "-loop", "0", str(tmp)], check=True)
        set_gif_delays(tmp, delays)
        mb = tmp.stat().st_size / 1e6
        tried.append((mb, colors, dither, tmp))
        print(f"  try {colors} colors, dither={dither}: {mb:.2f} MB", flush=True)
        if mb <= soft_mb:
            chosen = tried[-1]
            break
    if chosen is None:
        ok = [t for t in tried if t[0] <= hard_mb]
        if not ok:
            raise SystemExit(f"GIF too large: {[round(t[0], 2) for t in tried]}")
        chosen = ok[0]
    mb, colors, dither, tmp = chosen
    shutil.copyfile(tmp, out_path)
    info = gif_info(out_path)
    keep_pal = sink.work.parent / f"{Path(out_path).stem}.palette.png"
    shutil.copyfile(sink.work / f"pal_{colors}_{dither}.png", keep_pal)
    info["fixed"] = (colors, dither, keep_pal)
    assert info["delays"] == [d * 10 for d in delays], "delay readback mismatch"
    assert info["all40"]
    assert info["frames"] == len(sink.groups)
    assert abs(info["total"] - sink.n / FPS) < 1e-6
    print(f"wrote {Path(out_path).name}: {info['size'][0]}x{info['size'][1]} {info['mb']:.2f} MB "
          f"{info['total']:.2f}s {sink.n} frames@{FPS}fps -> {info['frames']} gif frames "
          f"({colors} colors, {dither})", flush=True)
    return info


# ---- 座標表（targets.txt） ----
def update_targets(title, rows):
    """docs/media/targets.txt の「## title」節だけを書き換える（他のGIFの節は残す）。"""
    path = ROOT / "targets.txt"
    sections = {}
    order = []
    if path.exists():
        cur = None
        for line in path.read_text().splitlines():
            if line.startswith("## "):
                cur = line[3:].strip()
                order.append(cur)
                sections[cur] = []
            elif cur is not None and line.strip():
                sections[cur].append(line)
    if title not in sections:
        order.append(title)
    sections[title] = rows
    head = ["# README用GIFのポインター座標表（各生成スクリプトが自分の節を書き換える）",
            "# 座標はGIF上のpx。center=実測した対象の中心を変換した値、pointer=そのコマのポインター位置"]
    out = head + [""]
    for k in order:
        out += [f"## {k}"] + sections[k] + [""]
    path.write_text("\n".join(out))
