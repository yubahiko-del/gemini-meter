#!/usr/bin/env python3
"""左右比較デモGIF（Neon 高 vs ヘリウム 標準）を実機iPhoneの画面収録から作る。

設計書 4章・4.1章（README用・1160x840・30秒・25fps）に沿う。設計の「Chrome窓2つ」は、
実素材に合わせて iPhone フレーム2台（左 Neon 高＝濃緑、右 ヘリウム 標準＝明緑）で読み替える。

  #1 0.0-3.0  タイトル（1コマ目が完成画面）。2.6秒から部品が消える
  #2 3.0-4.2  2台がカットで入り、ラベルがフェード（容量のため設計5章②: 入場の上昇はやめた）
  #3 4.2-8.2  右でモデル選択メニュー→「日々の暮らしをサポート（ヘリウム）」、左はバッジを開く
  #4 8.2-11.0 寄り①（0.6秒、設計5章③）。両方のバッジの倍率が切り替わる（左23倍・右2.2倍）
  #5 11.0-12.0 引き①はカット（設計5章①）
  #6 12.0-17.5 左で送信→0.3秒遅れて右で送信→豆電球（計算中）→回答が流れる
  #7 17.5-21.0 寄り②（カット）。バッジに「この質問 6.9 Wh／約0.81 Wh」
  実素材のカメラの動きは1回0.6秒あたり約3.5MBかかり、3回動かすと15MBを超えたため、
  動かすのは見せ場（倍率の切り替わり）への寄り①だけにした。
  #8 21.0-25.5 比較カード（左の数値→右の数値→中央→注記、間隔300ms、カウントアップなし）
  #9 25.5-30.0 ロゴのアウトロ→最後の0.6秒でタイトル画面の配置に戻る（ループがつながる）

--note on  : A版 demo-compare_note.gif（カード右下に「倍率はモデルごとの軽い質問が基準」）
--note off : B版 demo-compare_nonote.gif（注記なし。カードの大きさ・他の要素・尺は同じ）
--note both: 同じ素材・同じ座標表から2回書き出す（既定）

素材の扱い:
- 元動画(720x1566, 30fps)から CROP の範囲だけ使う（ステータスバー＝時刻・録画表示、
  アドレスバー、Safariツールバーは切り落とす）。上端は黒帯＋Dynamic Island を描く。
- Gemini右上のアカウント画像（個人のプロフィール画像）は毎フレーム灰色の丸で隠す。
- Neon の 45.4〜54.3秒（電力メーターのパネルが本文に重なるグリッチ）は使わない。
- 時間の短縮は画面内のカット（左右それぞれ）で行う。クロスフェードは使わない。
- 「今日0回」からの撮り直しはしない（既存素材のみ）。1回あたりの値は、バッジの
  「この質問 約6.9 Wh／約0.81 Wh」（実機表示）で見せる。

ポインター: タップ時刻は画面の反応（パネル・メニュー・吹き出しが出始めたコマ）から
逆算した元動画の時刻、位置は元動画で測った部品の中心（座標表 TAPS）。
元動画座標→画面は to_world() の1式だけで変換し、カメラは cam_map() の1式だけ。
タップのコマでポインター中心＝対象中心を assert し、表を targets.txt に書く。
"""
import argparse
import math
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

sys.path.insert(0, str(Path(__file__).resolve().parent))
import gif_common as G  # noqa: E402

ROOT = Path(__file__).resolve().parent
VID = Path.home() / "workspace/user/media_library/video"
HELIUM = VID / "15/15bf8fa22e08ee98718d1953ad820467e37d3405ceac44fc726c4b75c08966f3.mp4"
NEON = VID / "b0/b04d1158bf9ea526c60633928271a51a4c79a860b109641bd212f290de166182.mp4"
WORK = Path.home() / ".cache/demo-compare-build"       # /tmp は512MBしかない
W, H = 1160, 840
DUR = 30.0
N_FRAMES = round(DUR * G.FPS)
SS = 2                                   # 実機画面の層は2倍で描いて縮小（寄りでもぼけない）
SRC_FPS = 30

# ---- 色（承認済みの色分け: Neon高=濃緑 / ヘリウム標準=明緑） ----
NEON_C = (15, 77, 46)        # #0F4D2E
HELI_C = (42, 138, 90)       # #2A8A5A
HELI_TAG = (30, 122, 76)     # #1E7A4C
HELI_BAR = (143, 212, 171)   # #8FD4AB

# ---- 共有ジオメトリ（世界座標＝カメラ等倍のときの画面座標） ----
CROP = (0, 196, 720, 1424)               # 元動画から使う範囲
CROP_W, CROP_H = CROP[2] - CROP[0], CROP[3] - CROP[1]
LABEL_CY = 50                            # 機種ラベルの縦中央
PHONE_Y, PHONE_H = 96, 640
RIM, BEZEL = 3, 8
FRAME = RIM + BEZEL
STRIP = 36                               # Dynamic Island 用の上端帯（時刻・電池は描かない）
SCREEN_H = PHONE_H - 2 * FRAME
CH = SCREEN_H - STRIP
CW = round(CH * CROP_W / CROP_H)
PHONE_W = CW + 2 * FRAME
GAP = 48
PX = {"L": W // 2 - GAP // 2 - PHONE_W, "R": W // 2 + GAP // 2}
SCREEN_R = 40
PHONE_R = SCREEN_R + FRAME
assert PHONE_Y + PHONE_H <= H - G.CAP_BOTTOM - G.CAP_H - 16, "字幕と本体の間は16px以上"


def to_world(side, sx, sy):
    """元動画のピクセル座標 -> 世界座標（等倍）。ポインター・部品位置の変換はこの1式だけ。"""
    return (PX[side] + FRAME + (sx - CROP[0]) * CW / CROP_W,
            PHONE_Y + FRAME + STRIP + (sy - CROP[1]) * CH / CROP_H)


# ---- カメラ（設計 3.7・3.8: 大きな動きは3回まで、各0.8秒） ----
CAM_FULL = (1.0, W / 2, H / 2)
# 寄り: 2台の本体がちょうど横幅に収まる倍率で、上部（バッジ・今のモード）へ。左右対称に切る
_ZOOM = W / (2 * PHONE_W + GAP)
CAM_ZOOM = (_ZOOM, W / 2, 150 + (H / 2 - 30) / _ZOOM)
# (開始秒, 長さ, 行き先)。長さ0はカット。
# 容量（15MB上限）のため設計5章の削り方の順に、①引きをカット、③寄りを0.6秒にした。
ZOOM_DUR = 0.6
CAM_PLAN = [(8.2, ZOOM_DUR, CAM_ZOOM),        # 寄り①（見せ場: 倍率の切り替わり）
            (11.0, 0.0, CAM_FULL),            # 引き①はカット
            (17.5, 0.0, CAM_ZOOM)]            # 寄り②（1回あたりの値）もカット（容量）
assert sum(1 for _, d, _ in CAM_PLAN if d > 0) <= 3


def camera(t):
    cam = CAM_FULL
    for t0, d, to in CAM_PLAN:
        if t < t0:
            break
        if d > 0 and t < t0 + d:
            u = G.CAM(prog_(t, t0, d))
            return tuple(a + (b - a) * u for a, b in zip(cam, to))
        cam = to
    return cam


def prog_(t, t0, d):
    return G.prog(t, t0, d)


def cam_map(cam, x, y):
    """世界座標 -> 画面座標。カメラの変換はこの1式だけ。"""
    z, cx, cy = cam
    return (x - cx) * z + W / 2, (y - cy) * z + H / 2


# ---- 素材の時間割（出力秒 -> 元動画秒）。(出力の開始秒, 元動画の開始秒, 速さ)。速さ0は静止 ----
SEGS = {
    "L": [(3.0, 0.0, 0), (5.4, 0.0, 1), (11.0, 5.6, 0), (11.6, 5.6, 1),
          (14.6, 40.0, 1),            # カット: 考え中（約33秒）を飛ばして回答が流れ始めるところへ
          (17.0, 54.6, 1),            # カット: 45.4〜54.3秒のグリッチ区間を飛ばす
          (18.3, 55.9, 0)],           # 「この質問 6.9 Wh」「+6.9 Wh」で静止
    "R": [(3.0, 11.0, 0), (4.73, 11.0, 1),
          (11.95, 27.92, 1),          # カット: 入力（約10秒）を飛ばして、同じ質問を入力し終えたところへ
          (15.04, 37.8, 1),           # カット: 考え中（約7秒）を飛ばして回答が流れ始めるところへ
          (18.84, 41.6, 0)],          # 「この質問 約0.81 Wh」で静止（42.0秒からパネルが開くので使わない）
}
SRC = {"L": NEON, "R": HELIUM}


def src_time(side, t):
    seg = None
    for s in SEGS[side]:
        if t + 1e-9 >= s[0]:
            seg = s
    if seg is None:
        seg = SEGS[side][0]
        return seg[1]
    t0, s0, rate = seg
    return s0 + (t - t0) * rate


def out_time(side, ts):
    """元動画の時刻 -> 出力秒（再生区間の中にただ1つあること）。"""
    hits = []
    segs = SEGS[side] + [(DUR, None, None)]
    for (t0, s0, rate), (t1, _, _) in zip(segs, segs[1:]):
        if rate and s0 <= ts <= s0 + (t1 - t0) * rate:
            hits.append(t0 + (ts - s0) / rate)
    assert len(hits) == 1, f"{side} 元{ts}s が出力に {len(hits)} 回現れる"
    return hits[0]


# ---- タップ（元動画で測った対象の中心、反応の出始めから逆算した時刻） ----
# (側, 名前, 元x, 元y, 元時刻, 根拠)
TAPS = [
    ("L", "BADGE_N", 655, 362, 2.33, "パネルが開き始める 2.40s（Neonはアプリ案内バナーなしの配置）"),
    ("L", "CLOSE_N", 640, 472, 5.00, "パネルの×。閉じ始め 5.07s"),
    ("L", "SEND_N", 618, 1308, 6.57, "送信ボタン。吹き出しが出る 6.63s"),
    ("R", "MODE_H", 205, 364, 11.97, "「Neon 標準 ▾」。メニューが開き始める 12.03s"),
    ("R", "HELIUM_ITEM", 340, 590, 13.27, "「日々の暮らしをサポート／ヘリウム」。選択されてメニューが閉じる 13.33s"),
    ("R", "BADGE_H", 655, 450, 14.50, "バッジ。パネルが開き始める 14.57s"),
    ("R", "CLOSE_H", 642, 560, 17.80, "パネルの×。閉じ始め 17.87s"),
    ("R", "SEND_KB", 620, 747, 28.83, "キーボード表示中の送信ボタン。吹き出しが出る 28.90s"),
]
POINTER_START = {"L": (430, 900), "R": (430, 900)}     # 出現位置（元動画座標）
POINTER_IN, POINTER_OUT = (3.0, 0.5), (13.5, 0.3)      # ポインターの出現・退場（開始秒, 長さ）


def build_tracks():
    tracks = {}
    for side in "LR":
        taps = sorted([(out_time(side, ts), name, to_world(side, sx, sy))
                       for s, name, sx, sy, ts, _ in TAPS if s == side])
        pos = to_world(side, *POINTER_START[side])
        prev_t = POINTER_IN[0]
        moves = []
        for t_tap, name, pt in taps:
            d = math.dist(pos, pt)
            dur = 0.5 + 0.3 * min(1.0, d / 300)            # 距離に応じて500〜800ms
            arrive = t_tap - 0.12
            start = max(prev_t + 0.25, arrive - dur)
            assert arrive - start >= 0.3, f"{name}: 移動時間が足りない"
            moves.append((start, arrive, pos, pt))
            pos, prev_t = pt, t_tap
        tracks[side] = dict(init=to_world(side, *POINTER_START[side]), moves=moves, taps=taps)
    return tracks


def track_pos(tr, t):
    pos = tr["init"]
    for t0, t1, a, b in tr["moves"]:
        if t < t0:
            return pos
        if t < t1:
            u = G.CAM(prog_(t, t0, t1 - t0))
            dx, dy = b[0] - a[0], b[1] - a[1]
            d = math.hypot(dx, dy) or 1
            arc = min(30.0, d * 0.08) * math.sin(math.pi * u)      # わずかに弧を描く
            return a[0] + dx * u - dy / d * arc, a[1] + dy * u + dx / d * arc
        pos = b
    return pos


# ---- 素材の読み込み ----
def extract_all():
    """必要な元動画の範囲を30fpsのJPEGにする。ファイル名＝元動画のコマ番号。"""
    need = {"L": set(), "R": set()}
    for side in "LR":
        for i in range(N_FRAMES):
            t = i / G.FPS
            if 2.9 <= t <= 25.8:
                need[side].add(round(src_time(side, t) * SRC_FPS))
    # 先頭タイトルのバッジ切り抜き用
    need["L"].add(round(5.4 * SRC_FPS))
    need["R"].add(round(18.3 * SRC_FPS))
    for side in "LR":
        d = WORK / "src" / side
        d.mkdir(parents=True, exist_ok=True)
        idx = sorted(need[side])
        # 連続する範囲ごとに切り出す
        runs, a = [], idx[0]
        for p, q in zip(idx, idx[1:] + [None]):
            if q is None or q > p + 3:
                runs.append((a, p))
                a = q
        for a, b in runs:
            tmp = d / f"run{a}"
            tmp.mkdir(exist_ok=True)
            subprocess.run(["ffmpeg", "-y", "-v", "error", "-ss", f"{a / SRC_FPS:.4f}", "-i", str(SRC[side]),
                            "-frames:v", str(b - a + 1), "-q:v", "2", str(tmp / "%05d.jpg")], check=True)
            for k, f in enumerate(sorted(tmp.glob("*.jpg"))):
                f.rename(d / f"{a + k:05d}.jpg")
            shutil.rmtree(tmp)
    return need


AVATAR_CENTERS = [(670, 275), (670, 363)]      # バナーなし／ありの配置


def conceal_avatar(im):
    """Gemini右上のアカウント画像（青い縁の丸）を灰色の丸に置き換える。"""
    a = np.asarray(im)
    d = ImageDraw.Draw(im)
    hit = []
    for cx, cy in AVATAR_CENTERS:
        ring = []
        for k in range(24):
            ang = 2 * math.pi * k / 24
            x, y = int(cx + 34 * math.cos(ang)), int(cy + 34 * math.sin(ang))
            r, g, b = a[y, x, :3].astype(int)
            ring.append(b > 150 and b > r + 50)
        if sum(ring) >= 10:
            d.ellipse([cx - 42, cy - 42, cx + 42, cy + 42], fill=(0, 0, 0))
            d.ellipse([cx - 26, cy - 26, cx + 26, cy + 26], fill=(95, 99, 104))
            hit.append((cx, cy))
    return hit


_last = {}
AVATAR_LOG = {"L": 0, "R": 0}
BLOCK, BLOCK_MEAN, BLOCK_MAX = 16, 2.5, 28     # 画面の静止部分を前のコマのまま保つしきい値


def screen_content(side, idx):
    """実機画面（2倍）。動画の圧縮ノイズでGIFの差分が画面全体に広がらないよう、
    16x16のブロックごとに、変化が小さければ前のコマの画素をそのまま使う（変化した所だけ更新）。
    カット（元動画で4コマ以上飛ぶ）では全体を入れ替える。"""
    prev = _last.get(side)
    if prev and prev[0] == idx:
        return prev[1]
    im = Image.open(WORK / "src" / side / f"{idx:05d}.jpg").convert("RGB")
    assert im.size == (720, 1566)
    if conceal_avatar(im):
        AVATAR_LOG[side] += 1
    new = np.asarray(im.crop(CROP).resize((CW * SS, CH * SS), Image.LANCZOS)).astype(np.int16)
    if prev and abs(idx - prev[0]) <= 3:
        old = prev[2]
        hh, ww = new.shape[0] // BLOCK * BLOCK, new.shape[1] // BLOCK * BLOCK
        d = np.abs(new - old)
        blk = d[:hh, :ww].reshape(hh // BLOCK, BLOCK, ww // BLOCK, BLOCK, 3)
        change = (blk.mean(axis=(1, 3, 4)) > BLOCK_MEAN) | (blk.max(axis=(1, 3, 4)) > BLOCK_MAX)
        # 変化したブロックの隣も更新して、境目に古い画素が残らないようにする
        grow = change.copy()
        grow[1:] |= change[:-1]; grow[:-1] |= change[1:]
        grow[:, 1:] |= grow[:, :-1].copy(); grow[:, :-1] |= grow[:, 1:].copy()
        m = np.ones(new.shape[:2], bool)
        m[:hh, :ww] = np.repeat(np.repeat(grow, BLOCK, 0), BLOCK, 1)
        new = np.where(m[..., None], new, old)
    scr = Image.new("RGB", (CW * SS, SCREEN_H * SS), (0, 0, 0))
    scr.paste(Image.fromarray(new.astype(np.uint8)), (0, STRIP * SS))
    _last[side] = (idx, scr, new)
    return scr


# ---- 本体（2倍で1回だけ描く） ----
_body = {}


def phone_body(side):
    if side in _body:
        return _body[side]
    s = SS
    pad = 40 * s
    bw, bh = PHONE_W * s, PHONE_H * s
    im = Image.new("RGBA", (bw + 2 * pad, bh + 2 * pad), (0, 0, 0, 0))
    sh, spad = G.shadow_sprite(bw, bh, PHONE_R * s, blur=14 * s)
    G.blit(im, sh, pad - spad, pad - spad + 10 * s)
    d = ImageDraw.Draw(im)
    btn = (52, 60, 56)
    x0, y0 = pad, pad
    d.rounded_rectangle([x0 - 4 * s, y0 + 104 * s, x0 + 4 * s, y0 + 132 * s], radius=2 * s, fill=btn)
    d.rounded_rectangle([x0 - 4 * s, y0 + 152 * s, x0 + 4 * s, y0 + 204 * s], radius=2 * s, fill=btn)
    d.rounded_rectangle([x0 - 4 * s, y0 + 216 * s, x0 + 4 * s, y0 + 268 * s], radius=2 * s, fill=btn)
    d.rounded_rectangle([x0 + bw - 4 * s, y0 + 172 * s, x0 + bw + 4 * s, y0 + 252 * s], radius=2 * s, fill=btn)
    ring = NEON_C if side == "L" else HELI_BAR
    d.rounded_rectangle([x0, y0, x0 + bw - 1, y0 + bh - 1], radius=PHONE_R * s, fill=ring)
    d.rounded_rectangle([x0 + RIM * s, y0 + RIM * s, x0 + bw - 1 - RIM * s, y0 + bh - 1 - RIM * s],
                        radius=(PHONE_R - RIM) * s, fill=(8, 10, 9))
    mask = Image.new("L", (CW * s, SCREEN_H * s), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, CW * s - 1, SCREEN_H * s - 1], radius=SCREEN_R * s, fill=255)
    # Dynamic Island（上端帯の中。画面内容とは重ねない）
    isl = Image.new("RGBA", (CW * s, SCREEN_H * s), (0, 0, 0, 0))
    di = ImageDraw.Draw(isl)
    iw, ih = 96 * s, 26 * s
    ix, iy = (CW * s - iw) // 2, 6 * s
    di.rounded_rectangle([ix - s, iy - s, ix + iw + s, iy + ih + s], radius=ih // 2 + s, fill=(58, 62, 60, 255))
    di.rounded_rectangle([ix, iy, ix + iw, iy + ih], radius=ih // 2, fill=(0, 0, 0, 255))
    di.ellipse([ix + iw - 22 * s, iy + 8 * s, ix + iw - 12 * s, iy + 18 * s], fill=(26, 32, 42, 255))
    _body[side] = (im, pad, mask, isl)
    return _body[side]


def label_sprite(side):
    text = "Neon 高" if side == "L" else "ヘリウム 標準"
    s = SS
    tw = G.text_width(text, 26 * s)
    w, h = int(tw + 52 * s), 46 * s
    im = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    if side == "L":
        d.rounded_rectangle([0, 0, w - 1, h - 1], radius=h // 2, fill=NEON_C + (255,))
        color = G.WHITE
    else:
        d.rounded_rectangle([0, 0, w - 1, h - 1], radius=h // 2, fill=G.WHITE + (255,), outline=HELI_C + (255,),
                            width=2 * s)
        color = HELI_TAG
    d.text((w / 2, h / 2), text, font=G.font(26 * s), fill=color, anchor="mm")
    return im


LABELS = {}


def render_world(t, alpha=1.0):
    """2倍の世界層（透明背景）。#2 の入場（24px上昇＋フェード、左→右150ms）もここで扱う。"""
    world = Image.new("RGBA", (W * SS, H * SS), (0, 0, 0, 0))
    for k, side in enumerate("LR"):
        # #2: 容量のため（設計5章の削り方②）、2台はカットで入れる。ラベルだけフェード
        a, dy = (1.0 if t >= 3.0 else 0.0), 0
        a *= alpha
        if a <= 0.001:
            continue
        body, pad, mask, isl = phone_body(side)
        layer = body.copy()
        scr = screen_content(side, round(src_time(side, t) * SRC_FPS)).convert("RGBA")
        scr.alpha_composite(isl)
        layer.paste(scr, (pad + FRAME * SS, pad + FRAME * SS), mask)
        G.blit(world, layer, (PX[side] * SS) - pad, (PHONE_Y + dy) * SS - pad, a)
        la = G.ENTER(prog_(t, 3.0 + 0.15 * k, 0.4)) * alpha
        if side not in LABELS:
            LABELS[side] = label_sprite(side)
        lb = LABELS[side]
        cx = (PX[side] + PHONE_W / 2) * SS
        G.blit(world, lb, cx - lb.width / 2, LABEL_CY * SS - lb.height / 2, la)
    return world


def world_to_canvas(world, cam):
    z, cx, cy = cam
    box = ((cx - W / 2 / z) * SS, (cy - H / 2 / z) * SS, (cx + W / 2 / z) * SS, (cy + H / 2 / z) * SS)
    return world.convert("RGBa").resize((W, H), Image.LANCZOS, box=box).convert("RGBA")


# ---- タイトル（#1）とループ末尾の入場 ----
TITLE_X = 72
HEAD = ["同じ質問でも、", "モデルで電力が変わる。"]
HEAD_SIZE = 64
SUBCOPY = "数値はすべて推定値"


def badge_crop(side, idx, scale=0.85):
    im = Image.open(WORK / "src" / side / f"{idx:05d}.jpg").convert("RGB")
    # 右上のアカウント画像（緑の写真＋青い縁）を含めないよう、バッジの行だけを探す
    box = (340, 312, 712, 420) if side == "L" else (340, 400, 712, 508)
    reg = np.asarray(im.crop(box)).astype(int)
    green = (reg[..., 1] > reg[..., 0] + 30) & (reg[..., 1] > 70)
    ys, xs = np.nonzero(green)
    x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
    pill = im.crop((box[0] + x0, box[1] + y0, box[0] + x1, box[1] + y1)).convert("RGBA")
    m = Image.new("L", (pill.width * 4, pill.height * 4), 0)
    ImageDraw.Draw(m).rounded_rectangle([0, 0, m.width - 1, m.height - 1], radius=m.height // 2, fill=255)
    pill.putalpha(m.resize(pill.size, Image.LANCZOS))
    w, h = round(pill.width * scale), round(pill.height * scale)
    return pill.resize((w, h), Image.LANCZOS)


TITLE_PARTS = None


def title_parts():
    """タイトルの部品と最終位置。(名前, sprite, x, y, 種類)。"""
    global TITLE_PARTS
    if TITLE_PARTS:
        return TITLE_PARTS
    parts = []
    sp, pad, pw, ph = G.brand_pill()
    top = H / 2 - 150
    parts.append(("pill", sp, TITLE_X - pad, top - pad, "text"))
    y = top + ph + 28 + 40
    for line in HEAD:
        s = G.text_sprite(line, HEAD_SIZE, G.INK, True)
        parts.append((line, s, TITLE_X - 2, y - s.height / 2, "text"))
        y += HEAD_SIZE * 1.25
    s = G.text_sprite(SUBCOPY, 26, G.SUB, False)
    parts.append(("sub", s, TITLE_X - 2, y + 4 - s.height / 2, "text"))
    head_right = TITLE_X + max(G.text_width(t, HEAD_SIZE) for t in HEAD)
    bn = badge_crop("L", round(5.4 * SRC_FPS))
    bh = badge_crop("R", round(18.3 * SRC_FPS))
    bx = W - 56 - max(bn.width, bh.width)
    assert bx - head_right >= 24, f"見出しとバッジが近すぎる {bx - head_right:.0f}px"
    LAB = 40                                   # ラベルの行の高さ（バッジの上）
    for k, (side, b, by) in enumerate([("L", bn, top + 56), ("R", bh, top + 56 + bn.height + 72)]):
        lab = G.text_sprite("Neon 高" if side == "L" else "ヘリウム 標準", 24,
                            NEON_C if side == "L" else HELI_TAG, True)
        sh, spad = G.shadow_sprite(b.width, b.height, b.height // 2, blur=10)
        card = Image.new("RGBA", (b.width + 2 * spad, b.height + 2 * spad + LAB), (0, 0, 0, 0))
        card.alpha_composite(sh, (0, LAB + 6))
        card.alpha_composite(lab, (spad - 2, spad + LAB // 2 - 6 - lab.height // 2))
        card.alpha_composite(b, (spad, spad + LAB))
        parts.append((f"badge{side}", card, bx - spad, by - LAB - spad, "badge"))
    TITLE_PARTS = parts
    return parts


def draw_title(canvas, t):
    """#1: 0〜2.6秒は完成状態で静止。2.6秒からバッジが12px下がりながら、文字はその場で消え、
    2.96秒に消え終わる。3.0秒の実機画面の入りとの間を1コマ以内にし、背景だけの間を作らない。"""
    for name, sp, x, y, kind in title_parts():
        if kind == "badge":
            u = G.EASE_IN(prog_(t, 2.6, 0.36))
            G.blit(canvas, sp, x, y + 12 * u, 1 - u)
        else:
            u = G.EASE_IN(prog_(t, 2.66, 0.3))
            G.blit(canvas, sp, x, y, 1 - u)


ENTRY_DELAYS = [0.0, 0.04, 0.08, 0.12, 0.16, 0.16]


def draw_title_entry(canvas, tl):
    """ループ末尾: 見出しの入場と同じ動き（下から12px、ENTER）で、1コマ目と同じ位置に入る。"""
    for (name, sp, x, y, kind), dl in zip(title_parts(), ENTRY_DELAYS):
        a, dy = G.enter(tl, dl, 0.28, 12)
        G.blit(canvas, sp, x, y + dy, a)


# ---- 比較カード（#8・4.1章） ----
CARD = (150, 430, 1010, 720)
CARD_T0 = 21.0
NOTE_TEXT = "倍率はモデルごとの軽い質問が基準"


def value_sprite(prefix, num, unit, color):
    f_s, f_n = G.font(28), G.font(72)
    w = f_s.getlength(prefix) + f_n.getlength(num) + f_s.getlength(unit) + 12
    im = Image.new("RGBA", (int(w) + 8, 100), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    base = 78
    x = 2
    d.text((x, base), prefix, font=f_s, fill=color, anchor="ls"); x += f_s.getlength(prefix) + 2
    d.text((x, base), num, font=f_n, fill=color, anchor="ls"); x += f_n.getlength(num) + 8
    d.text((x, base), unit, font=f_s, fill=color, anchor="ls")
    return im


CARD_PARTS = None


def card_parts():
    global CARD_PARTS
    if CARD_PARTS:
        return CARD_PARTS
    x0, y0, x1, y1 = CARD
    lcx, rcx, mcx = x0 + 160, x1 - 160, (x0 + x1) / 2
    vy = y0 + 132
    L = value_sprite("約", "6.9", "Wh", NEON_C)
    R = value_sprite("約", "0.81", "Wh", HELI_TAG)
    lab_l = G.text_sprite("Neon 高", 26, NEON_C, True)
    lab_r = G.text_sprite("ヘリウム 標準", 26, HELI_TAG, True)
    mid = G.text_sprite("約8.5倍の差", 44, G.INK, True)
    basis = G.text_sprite("推定値・同じ質問1回あたり（Whの比）", 24, G.SUB, False)
    note = G.text_sprite(NOTE_TEXT, 20, G.SUB, False)
    parts = {
        "left": [(lab_l, lcx - lab_l.width / 2, y0 + 52 - lab_l.height / 2), (L, lcx - L.width / 2, vy - 78 + 22)],
        "right": [(lab_r, rcx - lab_r.width / 2, y0 + 52 - lab_r.height / 2), (R, rcx - R.width / 2, vy - 78 + 22)],
        "center": [(mid, mcx - mid.width / 2, vy - mid.height / 2),
                   (basis, mcx - basis.width / 2, y0 + 214 - basis.height / 2)],
        "note": [(note, x1 - 28 - note.width + 4, y1 - 30 - note.height / 2)],
    }
    # 要素どうしが重ならないことを確かめる（数値と中央の文、説明と注記）
    lv = (lcx - L.width / 2, lcx + L.width / 2)
    rv = (rcx - R.width / 2, rcx + R.width / 2)
    mv = (mcx - mid.width / 2, mcx + mid.width / 2)
    assert lv[1] + 16 < mv[0] and mv[1] + 16 < rv[0], f"カードの数値と中央が近い {lv} {mv} {rv}"
    nb = parts["note"][0]
    assert nb[2] - (y0 + 214 + basis.height / 2) > -8 or nb[1] > mcx + basis.width / 2, "注記が説明に重なる"
    assert nb[1] >= x0 + 16 and nb[2] + nb[0].height <= y1 + 8
    CARD_PARTS = parts
    return parts


def draw_card(canvas, t, note, alpha=1.0):
    if t < CARD_T0:
        return
    x0, y0, x1, y1 = CARD
    a, dy = G.enter(t, CARD_T0, 0.35, 12)
    a *= alpha
    G.draw_shadow(canvas, (x0, y0 + dy, x1, y1 + dy), 24, a)
    card = Image.new("RGBA", (x1 - x0, y1 - y0), (0, 0, 0, 0))
    ImageDraw.Draw(card).rounded_rectangle([0, 0, x1 - x0 - 1, y1 - y0 - 1], radius=24, fill=G.WHITE + (255,))
    G.blit(canvas, card, x0, y0 + dy, a)
    order = [("left", 0.3), ("right", 0.6), ("center", 0.9)] + ([("note", 1.2)] if note else [])
    for key, dt in order:
        pa, pdy = G.enter(t, CARD_T0 + dt, 0.4, 8)
        for sp, x, y in card_parts()[key]:
            G.blit(canvas, sp, x, y + pdy + dy, pa * alpha)


# ---- 字幕 ----
CAPTIONS = G.Captions([
    (3.0, 5.2, "左右で同じ質問を送ります"),
    (5.2, 8.2, "モデルだけを変えます"),
    (8.2, 11.0, "モデルに合わせて、倍率が切り替わる"),
    (12.0, 17.5, "同じ質問を送ると"),
    (17.5, 21.0, "1回あたりの推定値が出る"),
    (21.0, 25.5, "同じ質問で、約8.5倍の差（推定）"),
], W, H)

OUTRO_T0, OUTRO_DUR = 25.5, 4.5
OUTRO_EXTRA = "Chrome拡張 ／ iPhoneはSafari＋Userscripts"


def render(i, note, tracks):
    t = i / G.FPS
    canvas = G.new_canvas(W, H)
    if t < 3.0:
        draw_title(canvas, t)
    fade = 1 - G.ENTER(prog_(t, OUTRO_T0, 0.2))           # アウトロ: 部品が200msで消える
    if 2.9 <= t < OUTRO_T0 + 0.2:
        cam = camera(t)
        world = render_world(t, fade)
        G.blit(canvas, world_to_canvas(world, cam), 0, 0)
        for side in "LR":
            k = G.ENTER(prog_(t, POINTER_IN[0] + 0.15 * (side == "R"), POINTER_IN[1]))
            k *= 1 - G.EASE_IN(prog_(t, POINTER_OUT[0], POINTER_OUT[1]))
            if k <= 0.001:
                continue
            tr = tracks[side]
            px, py = cam_map(cam, *track_pos(tr, t))
            last = [(tt, p) for tt, _, p in tr["taps"] if tt <= t + 1e-9]
            since, txy = (t - last[-1][0], cam_map(cam, *last[-1][1])) if last else (None, None)
            G.draw_touch(canvas, px, py, since, k, txy)
        draw_card(canvas, t, note, fade)
    if t >= OUTRO_T0:
        G.draw_outro(canvas, t - OUTRO_T0, OUTRO_DUR, extra=OUTRO_EXTRA)
    if t >= DUR - 0.5:
        draw_title_entry(canvas, t - (DUR - 0.5))
    CAPTIONS.draw(canvas, t)
    return canvas.convert("RGB")


def check_pointer(tracks):
    """タップのコマで、ポインター中心が対象中心（元動画の実測→to_world→cam_map）に一致するか。"""
    rows = []
    for side in "LR":
        tr = tracks[side]
        for tt, name, pt in tr["taps"]:
            f = math.ceil(tt * G.FPS - 1e-9)        # 波紋が出始める最初のコマ
            t = f / G.FPS
            cam = camera(t)
            p = cam_map(cam, *track_pos(tr, t))
            q = cam_map(cam, *pt)
            delta = (p[0] - q[0], p[1] - q[1])
            assert abs(delta[0]) < 0.01 and abs(delta[1]) < 0.01, f"{name}: pointer != target {delta}"
            # 対象が画面内（本体の画面の中）にあること
            sx0, sy0 = cam_map(cam, PX[side] + FRAME, PHONE_Y + FRAME)
            sx1, sy1 = cam_map(cam, PX[side] + FRAME + CW, PHONE_Y + FRAME + SCREEN_H)
            assert sx0 <= q[0] <= sx1 and sy0 <= q[1] <= sy1 and 0 <= q[0] < W and 0 <= q[1] < H, name
            src = next(x for x in TAPS if x[1] == name)
            rows.append(f"{side} {name:12s} src=({src[2]},{src[3]}) src_t={src[4]:6.2f}s out_t={tt:6.3f}s "
                        f"frame={f:3d} center=({q[0]:7.2f},{q[1]:7.2f}) pointer=({p[0]:7.2f},{p[1]:7.2f}) "
                        f"delta=({delta[0]:.2f},{delta[1]:.2f}) zoom={cam[0]:.2f}  # {src[5]}")
    return rows


def write_targets(rows):
    G.update_targets("demo-compare (1160x840, 25fps)",
                     ["# 元動画(720x1566)の実測中心 -> to_world() -> cam_map()。"
                      "タップが始まる最初のコマでポインター中心と比較"] + rows)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--note", choices=["on", "off", "both"], default="both")
    ap.add_argument("--preview", help="カンマ区切りの秒。そのコマだけPNGに書いて終わる")
    ap.add_argument("--reuse-src", action="store_true", help="抽出済みの素材を使い回す（確認用）")
    args = ap.parse_args()
    WORK.mkdir(parents=True, exist_ok=True)
    if not (args.reuse_src and (WORK / "src").exists()):
        if (WORK / "src").exists():
            shutil.rmtree(WORK / "src")
        extract_all()
    tracks = build_tracks()
    if args.preview:
        pv = WORK / "preview"
        pv.mkdir(exist_ok=True)
        for s in args.preview.split(","):
            i = round(float(s) * G.FPS)
            for note in ([True, False] if args.note == "both" else [args.note == "on"]):
                render(i, note, tracks).save(pv / f"t{float(s):05.2f}_{'A' if note else 'B'}.png")
        print("preview ->", pv)
        return
    rows = check_pointer(tracks)
    for r in rows:
        print(" ", r)
    write_targets(rows)
    card_parts()
    variants = {"on": [True], "off": [False], "both": [True, False]}[args.note]
    first = None
    fixed = None
    for note in variants:
        name = "demo-compare_note.gif" if note else "demo-compare_nonote.gif"
        sink = G.FrameSink(WORK / ("out_note" if note else "out_nonote"))
        for i in range(N_FRAMES):
            img = render(i, note, tracks)
            if i == 0:
                first = np.asarray(img)
            if i == N_FRAMES - 1:
                last = np.asarray(img)
                diff = np.abs(first.astype(int) - last.astype(int))
                print(f"  loop seam: last vs first max diff {diff.max()}, mean {diff.mean():.4f}")
                assert diff.max() <= 2, "ループの継ぎ目で絵がずれる"
            sink.add(img)
            if i % 125 == 0:
                print(f"  {name}: frame {i}/{N_FRAMES}", flush=True)
        # A版で決めたパレットと減色設定を、B版にもそのまま使う（注記以外の画素を一致させる）
        info = G.write_gif(sink, ROOT / name, fixed=fixed,
                           keep_colors=[G.INK, G.SUB, G.WHITE, NEON_C, HELI_C, HELI_TAG, HELI_BAR, G.PRODUCT])
        fixed = fixed or info["fixed"]
    print("avatar concealed in frames (cached screens):", AVATAR_LOG)


if __name__ == "__main__":
    main()
