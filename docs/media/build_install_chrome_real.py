#!/usr/bin/env python3
"""Chrome 版インストール手順 GIF を実画面スクリーンショットから生成する（v3: 設計書7章の見た目）。

承認済みの前提（変えない）: 実画面・全画面（パン/ズーム/部分切り取りなし）・ZIP展開の因果順・
Mac風フレーム・カーソル平均600px/s・1場面1アクション。
v3で設計書（20261219_gemini-power-meter_readme-gif-design.md）から適用したもの:
  - 25fps、全コマの待ち時間が40msの倍数。1コマ目は完成したチェックリストのタイトル
    「Chromeへの導入は4ステップ」＋カード4枚（2.4秒からまとめて消える）
  - 共通の柔らかいグラデーション背景、薄い影の窓（角丸12px）。窓の3つの丸は灰色（信号色を使わない）
  - 字幕は下中央の白ピル（手順ごとに1文）。窓のタイトルバー右に進み具合「手順 n/4」、完了でチェック
  - クリック: カーソルが120msで90%に縮んで戻り、押した位置に直径28pxの輪が300msで広がって消える
  - 注目の輪（クリックしない対象）は灰色の細い輪（旧版の黄色い輪はやめた）
  - 遷移はカット。クロスフェードはファイル→Chromeへの切り替え1回だけ（0.32秒）
  - 最後はロゴのアウトロ（2.48秒）→タイトルのチェックリストに戻ってループする
  - 寄り（ズーム）は使わない（承認済みの「全画面で見せる」を優先。設計の寄り①②は外した）

入力: docs/media/real-shots2/*-full.png（1920x1080、上部38pxはOSトップパネルなので切り落とす）
出力: docs/media/install-chrome.gif
チェック用フレーム: ~/.cache/chrome-gif3/check/
"""
import math
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageOps

sys.path.insert(0, str(Path(__file__).resolve().parent))
import gif_common as G  # noqa: E402

HERE = Path(__file__).resolve().parent
SHOTS = HERE / "real-shots2"
OUT = HERE / "install-chrome.gif"
WORK = Path.home() / ".cache/chrome-gif3"
CHECK = WORK / "check"
FPS = G.FPS

# ---- レイアウト ---------------------------------------------------------
W, H = 1160, 720
CROP_TOP = 38               # OSトップパネル（時刻・通知）を切り落とす
SRC_W, SRC_H = 1920, 1080 - CROP_TOP
WIN_Y = 40
WIN_BOTTOM = H - G.CAP_BOTTOM - G.CAP_H - 16      # 字幕と窓の間は16px
TITLE_H = 30
WIN_R = 12
BORDER = 2
IMG_H = WIN_BOTTOM - WIN_Y - TITLE_H - BORDER
S = IMG_H / SRC_H           # 全画面が歪まず全体入る等倍率（パン・ズーム・部分切り取りなし）
IMG_W = round(SRC_W * S)
WIN_W = IMG_W + 2 * BORDER
WIN_H = TITLE_H + IMG_H + BORDER
WIN_X = (W - WIN_W) // 2
X_OFF, Y_OFF = WIN_X + BORDER, WIN_Y + TITLE_H
assert WIN_X >= 56, "外周の余白は左右56px以上"


def to_canvas(x, y):
    """実測座標（1920x1080系）-> キャンバス座標。変換はこの1式だけ。"""
    return (x * S + X_OFF, (y - CROP_TOP) * S + Y_OFF)


# ---- タイミング（フレーム） ---------------------------------------------
T_TITLE = 75                # 3.0秒のタイトル
WIN_IN = 10                 # 窓の入場 0.4秒
XF = 8                      # クロスフェード（1回だけ、0.32秒）
CLICK_HOLD = 10             # クリック後の静止（輪が見える）
RING_HOLD = 12
TAIL = 4                    # 場面末尾の静止
END_HOLD = 10
OUTRO = 62                  # 2.48秒（設計は2.5秒。25fpsのコマに合わせる）
PTR_SPEED = 600.0           # ポインター平均速度 px/s（全場面共通の1式）
MOVE_MIN, MOVE_MAX = 0.32, 2.10

# ---- 個人情報の除去（1920x1080系の実測ボックス） -------------------------
CONCEAL = {
    "00-zip-full":       [((163, 104, 214, 136), "ホーム")],
    "01-menu-full":      [((163, 104, 214, 136), "ホーム")],
    "02-extracted-full": [((163, 104, 214, 136), "ホーム")],
    "06-dialog-full":    [((686, 138, 732, 162), None)],   # ホームアイコンだけ残す
    "07-card-full":      [((622, 530, 920, 554), None)],   # 拡張機能ID
}

P0 = (580.0, 350.0)         # 窓が出たときのポインター位置

# enter: fade=クロスフェード（1回だけ） / cut
# actions: (kind, name, (x, y))  座標は1920x1080系の実測値
SCENES = [
    dict(shot="00-zip-full", group=0, enter="cut", actions=[("ring", "zip", (67, 187))]),
    dict(shot="01-menu-full", group=0, enter="cut", actions=[("click", "extract", (138, 572))]),
    dict(shot="02-extracted-full", group=0, enter="cut", actions=[("ring", "folder", (67, 187))]),
    dict(shot="03b-typed-full", group=1, enter="fade", actions=[("ring", "address", (420, 116))]),
    dict(shot="04-ext-full", group=1, enter="cut", actions=[("click", "devmode", (1888, 181))]),
    dict(shot="05-devmode-full", group=2, enter="cut", actions=[("click", "load", (221, 251))]),
    dict(shot="06-dialog-full", group=2, enter="cut",
         actions=[("ring", "extrow", (700, 210)), ("click", "select", (1437, 934))]),
    dict(shot="07-card-full", group=2, enter="cut", actions=[("ring", "toggle", (968, 630))]),
    dict(shot="08-gemini-full", group=3, enter="cut", actions=[("click", "badge", (1782, 263))]),
    dict(shot="09-consent-full", group=3, enter="cut", actions=[("click", "consent", (1624, 664))]),
    dict(shot="10-started-full", group=3, enter="cut", actions=[("ring", "wh", (1580, 413))]),
]
# 手順（タイトルのカード／字幕）。字幕は1手順1文・20字以内
STEPS = ["ZIPを入手して展開", "デベロッパーモードをオン", "フォルダを選んで読み込む", "Geminiを開いて同意"]
CAPTIONS_BY_GROUP = ["ZIPを入手して展開", "拡張機能ページでデベロッパーモードをオン",
                     "展開したフォルダを選んで読み込む", "Geminiを開いて、初回だけ同意"]
N_SC = len(SCENES)
assert sum(1 for s in SCENES if s["enter"] == "fade") <= 1, "クロスフェードは1本1回まで"


def dist(a, b):
    return math.hypot(a[0] - b[0], a[1] - b[1])


def lerp(a, b, u):
    return (a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u)


def ease_move(u):
    """ポインター移動用: 加速25%・等速50%・減速25%の台形速度プロファイル（承認版と同じ）。"""
    u = min(max(u, 0.0), 1.0)
    a = 0.25
    if u < a:
        t = u / a
        return a * (t ** 3 - 0.5 * t ** 4) / (1 - a)
    if u > 1 - a:
        t = (1 - u) / a
        return 1 - a * (t ** 3 - 0.5 * t ** 4) / (1 - a)
    return (0.5 * a + (u - a)) / (1 - a)


# ---- タイムライン -------------------------------------------------------
PTR_SEGS = []      # (f0, f1, p0, p1, label)
EFFECTS = []       # (kind, f0, f1, pos)
TARGETS = []       # (kind, frame, scene, canvas_pos, name)
STARTS = []
SPEEDS = []
f = T_TITLE
ptr = P0
for si, sc in enumerate(SCENES):
    STARTS.append(f)
    f += WIN_IN if si == 0 else (XF if sc["enter"] == "fade" else 0)
    for kind, name, (x, y) in sc["actions"]:
        end = to_canvas(x, y)
        d = dist(ptr, end)
        sec = min(max(d / PTR_SPEED, MOVE_MIN), MOVE_MAX)
        n = max(1, round(sec * FPS))
        PTR_SEGS.append((f, f + n, ptr, end, f"s{si}:{name}"))
        SPEEDS.append((f"s{si}:{name}", d, n / FPS, d / (n / FPS)))
        f += n
        ptr = end
        TARGETS.append((kind, f, si, end, name))
        hold = CLICK_HOLD if kind == "click" else RING_HOLD
        EFFECTS.append(("click" if kind == "click" else "ring", f, f + hold, end))
        f += hold
    f += END_HOLD if si == N_SC - 1 else TAIL
OUTRO_START = f
TOTAL = f + OUTRO
DONE_FRAME = next(fc for kind, fc, si, pos, name in TARGETS if name == "consent")


def pointer_at(fr):
    p = P0
    for f0, f1, a, b, _ in PTR_SEGS:
        if fr >= f1:
            p = b
            continue
        if fr >= f0:
            return lerp(a, b, ease_move((fr - f0) / (f1 - f0)))
        break
    return p


def scene_state(fr):
    """(old, new, alpha)。alpha=1 で new のみ。"""
    for si in range(N_SC - 1, -1, -1):
        if fr >= STARTS[si]:
            if si > 0 and SCENES[si]["enter"] == "fade" and fr < STARTS[si] + XF:
                return (si - 1, si, (fr - STARTS[si] + 1) / (XF + 1))
            return (None, si, 1.0)
    return (None, 0, 1.0)


def group_at(fr):
    return SCENES[scene_state(fr)[1]]["group"]


# 字幕: 手順ごと。手順の最初の場面の開始〜次の手順の開始（最後はアウトロの開始まで）
_gstart = {}
for si, sc in enumerate(SCENES):
    _gstart.setdefault(sc["group"], STARTS[si])
_gb = [_gstart[g] for g in range(4)] + [OUTRO_START]
CAPTIONS = G.Captions([(_gb[g] / FPS, _gb[g + 1] / FPS, CAPTIONS_BY_GROUP[g]) for g in range(4)], W, H)


# ---- 素材 ---------------------------------------------------------------
def load_shot(name):
    im = Image.open(SHOTS / f"{name}.png").convert("RGB")
    assert im.size == (1920, 1080), f"{name} size {im.size}"
    d = ImageDraw.Draw(im)
    for k, (box, text) in enumerate(CONCEAL.get(name, [])):
        x0, y0, x1, y1 = box
        bg = im.getpixel(((x0 + x1) // 2, y0 + 2))
        d.rectangle(box, fill=bg)
        if text:
            fnt = G.font(19 if (x1 - x0) > 44 else 15, False)
            d.text(((x0 + x1) / 2, (y0 + y1) / 2), text, font=fnt, fill=(51, 51, 51), anchor="mm")
        im.crop((max(x0 - 80, 0), max(y0 - 40, 0), min(x1 + 80, 1920), min(y1 + 40, 1080))) \
          .resize((420, int(420 * (y1 - y0 + 80) / (x1 - x0 + 160))), Image.NEAREST) \
          .save(CHECK / f"conceal_{name}_{k}.png")
    im = im.crop((0, CROP_TOP, 1920, 1080))
    return im.resize((IMG_W, IMG_H), Image.LANCZOS)


def make_pointer(sc=1.15):
    k, pad = 4, 8
    pts = [(0, 0), (0, 21), (5, 16.5), (8.6, 24.5), (11.6, 23.2), (8.1, 15.4), (14.6, 15.4)]
    size = (int(16 * sc + 2 * pad), int(26 * sc + 2 * pad))
    big = Image.new("RGBA", (size[0] * k, size[1] * k), (0, 0, 0, 0))
    d = ImageDraw.Draw(big)
    d.polygon([((x * sc + pad) * k, (y * sc + pad) * k) for x, y in pts],
              fill=(0, 0, 0, 255), outline=(255, 255, 255, 255), width=7)
    spr = big.convert("RGBa").resize(size, Image.LANCZOS).convert("RGBA")
    shadow = Image.new("RGBA", size, (0, 0, 0, 0))
    shadow.putalpha(spr.getchannel("A").point(lambda v: int(v * 0.35)).filter(ImageFilter.GaussianBlur(1.5)))
    out = Image.new("RGBA", size, (0, 0, 0, 0))
    out.alpha_composite(shadow, (1, 2))
    out.alpha_composite(spr)
    return out, pad


# ---- 窓 -----------------------------------------------------------------
def window_layer(scr, group, done):
    """Mac風の窓（灰色の3つの丸、タイトル、右に手順 n/4）＋実画面。影込みの RGBA を返す。"""
    pad = 60
    lay = Image.new("RGBA", (WIN_W + 2 * pad, WIN_H + 2 * pad), (0, 0, 0, 0))
    G.draw_shadow(lay, (pad, pad, pad + WIN_W, pad + WIN_H), WIN_R, 1.0, blur=18, dy=10)
    d = ImageDraw.Draw(lay)
    x0, y0 = pad, pad
    d.rounded_rectangle([x0, y0, x0 + WIN_W - 1, y0 + WIN_H - 1], radius=WIN_R,
                        fill=(255, 255, 255, 255), outline=(190, 198, 193, 255), width=1)
    d.rounded_rectangle([x0 + 1, y0 + 1, x0 + WIN_W - 2, y0 + TITLE_H + WIN_R], radius=WIN_R - 1,
                        fill=(236, 239, 237, 255))
    d.rectangle([x0 + 1, y0 + TITLE_H, x0 + WIN_W - 2, y0 + TITLE_H + WIN_R], fill=(255, 255, 255, 255))
    d.line([(x0 + 1, y0 + TITLE_H - 1), (x0 + WIN_W - 2, y0 + TITLE_H - 1)], fill=(208, 214, 210, 255))
    for i in range(3):
        cx, cy, r = x0 + 20 + i * 20, y0 + TITLE_H // 2, 6
        d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(196, 202, 198, 255), outline=(170, 177, 173, 255))
    tf = G.font(15)
    d.text((x0 + WIN_W / 2, y0 + TITLE_H // 2), "gemini-meter", font=tf, fill=(95, 105, 100, 255), anchor="mm")
    # 進み具合「手順 n/4」（完了でチェック）
    label = f"手順 {group + 1}/4"
    lf = G.font(17)
    tw = lf.getlength(label)
    cw = tw + 22 + (22 if done else 0)
    px1 = x0 + WIN_W - 10
    px0 = px1 - cw
    d.rounded_rectangle([px0, y0 + 4, px1, y0 + TITLE_H - 4], radius=(TITLE_H - 8) // 2, fill=(255, 255, 255, 255),
                        outline=(205, 212, 208, 255))
    d.text((px0 + 11, y0 + TITLE_H // 2), label, font=lf, fill=G.INK + (255,), anchor="lm")
    if done:
        cx, cy = px1 - 17, y0 + TITLE_H // 2
        d.ellipse([cx - 8, cy - 8, cx + 8, cy + 8], fill=G.CHECK + (255,))
        d.line([(cx - 4, cy), (cx - 1, cy + 3), (cx + 4, cy - 3)], fill=(255, 255, 255, 255), width=2, joint="curve")
    scr_rgba = scr.convert("RGBA")
    mask = Image.new("L", (IMG_W, IMG_H), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, IMG_W - 1, IMG_H - 1], radius=WIN_R - 2, fill=255)
    ImageDraw.Draw(mask).rectangle([0, 0, IMG_W - 1, WIN_R], fill=255)
    lay.paste(scr_rgba, (x0 + BORDER, y0 + TITLE_H), mask)
    return lay, pad


# ---- タイトル（チェックリスト） -----------------------------------------
HEAD = ["Chromeへの", "導入は4ステップ"]
CARD_W, CARD_H, CARD_GAP = 500, 72, 16


def title_parts():
    parts = []
    head_h = 2 * 64 * 1.25
    y = H / 2 - head_h / 2 - 20
    sp, pad, pw, ph = G.brand_pill()
    parts.append(("pill", sp, 72 - pad, y - ph - 24 - pad))
    for line in HEAD:
        s = G.text_sprite(line, 64, G.INK, True)
        parts.append((line, s, 70, y + 40 - s.height / 2))
        y += 80
    s = G.text_sprite("Chrome拡張・数値はすべて推定値", 26, G.SUB, False)
    parts.append(("sub", s, 70, y + 22 - s.height / 2))
    head_right = 72 + max(G.text_width(t, 64) for t in HEAD)
    cx0 = W - 56 - CARD_W
    assert cx0 - head_right >= 32, "見出しとカードが近い"
    total = 4 * CARD_H + 3 * CARD_GAP
    cy0 = H / 2 - total / 2 - 20
    for i, text in enumerate(STEPS):
        sh, spad = G.shadow_sprite(CARD_W, CARD_H, 16, blur=10)
        card = Image.new("RGBA", sh.size, (0, 0, 0, 0))
        card.alpha_composite(sh, (0, 5))
        dd = ImageDraw.Draw(card)
        dd.rounded_rectangle([spad, spad, spad + CARD_W - 1, spad + CARD_H - 1], radius=16, fill=(255, 255, 255, 255))
        ccx, ccy = spad + 24 + 16, spad + CARD_H / 2
        dd.ellipse([ccx - 16, ccy - 16, ccx + 16, ccy + 16], fill=(232, 238, 234, 255))
        dd.text((ccx, ccy), str(i + 1), font=G.font(20), fill=G.INK + (255,), anchor="mm")
        ts = G.text_sprite(text, 30, G.INK, True)
        assert ts.width < CARD_W - 96, f"カードの文字が長い: {text}"
        card.alpha_composite(ts, (spad + 72 - 2, int(spad + (CARD_H - ts.height) / 2)))
        parts.append((f"card{i}", card, cx0 - spad, cy0 + i * (CARD_H + CARD_GAP) - spad))
    return parts


TITLE = None
ENTRY_DELAYS = [0.0, 0.04, 0.08, 0.12, 0.08, 0.12, 0.16, 0.20]


def draw_title(canvas, t):
    """1コマ目は完成状態。窓が入る直前（0.32秒）にまとめて消える。
    消え終わりと窓の入りの間を1コマ以内にし、背景だけの間（ちらつきに見える）を作らない。"""
    u = G.EASE_IN(G.prog(t, T_TITLE / FPS - 0.36, 0.32))
    for name, sp, x, y in TITLE:
        G.blit(canvas, sp, x, y + (12 * u if name.startswith("card") else 0), 1 - u)


def draw_title_entry(canvas, tl):
    for (name, sp, x, y), dl in zip(TITLE, ENTRY_DELAYS):
        a, dy = G.enter(tl, dl, 0.28, 12)
        G.blit(canvas, sp, x, y + dy, a)


# ---- 描画 ---------------------------------------------------------------
def pointer_sprite(px):
    if px > W - 40:
        return POINTER_FLIP, PTR_FLIP_TIP, PTR_PAD
    return POINTER, PTR_PAD, PTR_PAD


def draw_pointer(canvas, fr, k):
    px, py = pointer_at(fr)
    press = 1.0
    for kind, f0, f1, pos in EFFECTS:
        if kind == "click" and 0 <= (fr - f0) / FPS < 0.24:
            press = 1 - 0.10 * (1 - abs((fr - f0) / FPS - 0.12) / 0.12)
    spr, tx, ty = pointer_sprite(px)
    if press < 0.999:
        sw, sh = max(1, round(spr.width * press)), max(1, round(spr.height * press))
        spr = spr.resize((sw, sh), Image.LANCZOS)
        tx, ty = tx * press, ty * press
    ix, iy = math.floor(px), math.floor(py)
    fx, fy = px - ix, py - iy
    if fx > 0.01 or fy > 0.01:
        spr = spr.transform(spr.size, Image.AFFINE, (1, 0, -fx, 0, 1, -fy), resample=Image.BILINEAR)
    G.blit(canvas, spr, ix - round(tx), iy - round(ty), k)


def render(fr):
    t = fr / FPS
    canvas = G.new_canvas(W, H)
    if fr < T_TITLE:
        draw_title(canvas, t)
    elif fr < OUTRO_START + 5:
        old, new, a = scene_state(fr)
        scr = IMGS[new] if old is None else Image.blend(IMGS[old], IMGS[new], a)
        done = fr >= DONE_FRAME
        lay, pad = window_layer(scr, SCENES[new]["group"], done)
        win_a, dy = G.enter(t, T_TITLE / FPS, WIN_IN / FPS, 16)
        fade = 1 - G.ENTER(G.prog(fr, OUTRO_START, 5))
        G.blit(canvas, lay, WIN_X - pad, WIN_Y - pad + dy, win_a * fade)
        # 輪
        for kind, f0, f1, pos in EFFECTS:
            if not (f0 <= fr < f1):
                continue
            if kind == "click":
                u = (fr - f0) / FPS / 0.3
                if u < 1:
                    e = G.EASE_OUT(u)
                    G.draw_ring(canvas, pos[0], pos[1], 12 + 16 * e, 2, G.INK, 200 * (1 - e))
            else:
                fade_r = min(1.0, (fr - f0) / 4, (f1 - fr) / 4)
                diam = 44 + 4 * math.sin(2 * math.pi * (fr - f0) / 14)
                G.draw_ring(canvas, pos[0], pos[1], diam, 3, G.INK, 150 * fade_r)
        draw_pointer(canvas, fr, G.ENTER(G.prog(fr, T_TITLE + 4, 6)) * fade)
    if fr >= OUTRO_START:
        G.draw_outro(canvas, (fr - OUTRO_START) / FPS, OUTRO / FPS, compact=True)
    if fr >= TOTAL - 13:
        draw_title_entry(canvas, (fr - (TOTAL - 13)) / FPS)
    CAPTIONS.draw(canvas, t)
    return canvas.convert("RGB")


def main():
    global IMGS, POINTER, PTR_PAD, POINTER_FLIP, PTR_FLIP_TIP, TITLE
    CHECK.mkdir(parents=True, exist_ok=True)
    for p in CHECK.glob("*.png"):
        p.unlink()
    IMGS = [load_shot(sc["shot"]) for sc in SCENES]
    POINTER, PTR_PAD = make_pointer()
    POINTER_FLIP = ImageOps.mirror(POINTER)
    PTR_FLIP_TIP = POINTER.width - PTR_PAD
    TITLE = title_parts()

    # ---- assert ----
    rows = []
    for kind, fc, si, pos, name in TARGETS:
        old, new, a = scene_state(fc)
        assert old is None and new == si, f"{name}: target frame inside transition"
        p = pointer_at(fc)
        assert dist(p, pos) < 0.01, f"{name}: pointer != target"
        assert WIN_X + 8 <= pos[0] <= WIN_X + WIN_W - 8 and Y_OFF + 4 <= pos[1] <= WIN_Y + WIN_H - 4, f"{name}: off window"
        sx, sy = next(a_[2] for a_ in SCENES[si]["actions"] if a_[1] == name)
        rows.append(f"{kind:5s} {name:8s} src=({sx},{sy}) t={fc / FPS:6.2f}s frame={fc:3d} "
                    f"center=({pos[0]:7.2f},{pos[1]:7.2f}) tip=({p[0]:7.2f},{p[1]:7.2f}) "
                    f"delta=({p[0] - pos[0]:.2f},{p[1] - pos[1]:.2f})")
    pts = [pointer_at(i) for i in range(TOTAL)]
    steps_px = [dist(pts[i], pts[i + 1]) for i in range(TOTAL - 1)]
    max_step = max(steps_px)
    assert max_step <= 34, f"pointer jump {max_step:.1f}px"
    for label, d, sec, v in SPEEDS:
        if sec > MOVE_MIN + 1e-9 and sec < MOVE_MAX - 1e-9:
            assert abs(v / PTR_SPEED - 1) < 0.1, f"{label}: speed {v:.0f}"
    G.update_targets(f"install-chrome (1160x720, {FPS}fps)",
                     ["# real-shots2 の実測(1920x1080) -> to_canvas()。クリック/輪のコマでカーソル先端と比較",
                      f"# S={S:.5f} X_OFF={X_OFF} Y_OFF={Y_OFF} CROP_TOP={CROP_TOP}"] + rows)
    for r in rows:
        print(" ", r)

    first = render(0)
    seam = render(TOTAL - 1)
    sd = np.abs(np.asarray(first, dtype=np.int16) - np.asarray(seam, dtype=np.int16))
    assert sd.max() <= 2, f"loop seam max {sd.max()}"

    check_at = {0: "seam_first", TOTAL - 1: "seam_last", OUTRO_START + 30: "outro"}
    for k, (kind, fc, si, pos, name) in enumerate(TARGETS):
        check_at[fc] = f"target_{k:02d}_s{si}_{name}"
        check_at[fc + 2] = f"target_{k:02d}_s{si}_{name}_after"
    for si in range(1, N_SC):
        check_at[STARTS[si] - 1] = f"bound_{si - 1}to{si}_before"
        check_at[STARTS[si]] = f"bound_{si - 1}to{si}_after"
    sink = G.FrameSink(WORK / "out")
    for i in range(TOTAL):
        im = render(i)
        if i in check_at:
            im.save(CHECK / f"{i:04d}_{check_at[i]}.png")
        sink.add(im)
    info = G.write_gif(sink, OUT, keep_colors=[G.INK, G.SUB, G.WHITE, G.CHECK, G.PRODUCT])
    print(f"duration    : {TOTAL / FPS:.2f}s ({TOTAL} frames), title {T_TITLE / FPS:.2f}s, "
          f"outro {OUTRO / FPS:.2f}s from {OUTRO_START / FPS:.2f}s")
    print(f"window      : {WIN_W}x{WIN_H} at ({WIN_X},{WIN_Y}), screen {IMG_W}x{IMG_H} scale {S:.4f}")
    print("scene starts: " + ", ".join(f"{s / FPS:.2f}s" for s in STARTS))
    print("captions    : " + " | ".join(f"{a:.2f}-{b:.2f} {c}" for a, b, c in CAPTIONS.items))
    print(f"max pointer step: {max_step:.1f}px/frame, loop seam diff max {int(sd.max())}")
    for label, d, sec, v in SPEEDS:
        print(f"  {label:14s} dist={d:6.0f}px  time={sec:.2f}s  speed={v:.0f}px/s")


if __name__ == "__main__":
    main()
