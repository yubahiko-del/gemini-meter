#!/usr/bin/env python3
"""iPhone導入GIFを実機画面収録から生成する（v3: 設計書8章の見た目）。

承認済みの前提（変えない）: 実機の流れ（GitHub→ダウンロード→保存→Userscripts→SafariでGemini→
許可→同意）、場面の順・因果・元動画の切り出し範囲と出力秒、ポインター速度の統一（平均280px/s±15%、
ピーク1.2倍以内）、ちらつき除去（静止判定とポインター区間の固定）。
v3で設計書（20261219_gemini-power-meter_readme-gif-design.md）から適用したもの:
  - 25fps、待ち時間は40msの倍数。1コマ目は完成したタイトル: iPhoneにバッジが出たGemini画面＋
    見出し「iPhoneでも、Safariで。」＋手順カード4枚（全部表示）
  - 共通の柔らかいグラデーション背景、iPhoneの薄い影（14%）
  - 右の手順カードで現在地を示す（いまの手順は白い強調、終わった手順は緑のチェック、先の手順は薄く）
  - 字幕は下中央の白ピル（1文20字以内・2秒以上）。旧版の暗い帯の字幕は廃止
  - 保存名の注意は黄色の箱をやめ、白いカードの注記にした（黄色・信号色を使わない）
  - タップ: 指の丸（直径30px、白35%＋白い縁）が120msで85%に縮み、直径56pxまで広がる輪が300msで消える
  - 最後はロゴのアウトロ（2.48秒）→タイトルに戻ってループする
  - Gemini右上のアカウント画像（個人のプロフィール画像）は灰色の丸で隠す
  - 寄り（ズーム）は使わない（右の手順カードが常に読めるため。設計の寄り①②は外した）

素材:
- GitHub→ダウンロード→保存: video/56/...mp4 (44秒)
- App StoreのUserscripts画面: video/75/...mp4
- SafariでGemini→Userscripts許可→同意: video/b7/...mp4
個人情報区間(共有シート連絡先、iCloudファイル一覧、最近使った項目、アプリライブラリ、
設定の氏名/Wi-Fi名)は使わない。ステータスバーは全フレームで切り落とし、代わりに
Dynamic Islandだけの上端帯を描く(時刻・電池は出さない)。このiPhone内のフォルダ一覧は
Userscripts以外をぼかす。

レイアウトは「共有ジオメトリ」定数だけで決まる。ポインター座標は screen_xy(src_uv(x,y)) の1式だけ。
"""
import math
import shutil
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter

sys.path.insert(0, str(Path(__file__).resolve().parent))
import gif_common as G  # noqa: E402

ROOT = Path(__file__).resolve().parent
WORK = Path.home() / ".cache/safari-gif3"  # /tmpは512MBで溢れるため
VID_GH = Path.home()/"workspace/user/media_library/video/56/56e7a3551246bb4cbcffe4ef00a602f2c189cbcb4da17729881e3b7465bcc997.mp4"
VID_APP = Path.home()/"workspace/user/media_library/video/75/75b91ee6faa7c71b7397bc215c237467c03f1188e76bc3ada47b52d427594a56.mp4"
VID_B7 = Path.home()/"workspace/user/media_library/video/b7/b77a117e73e8638b6c7e41148ec1eba8ab5736ea8b9d4a52b9a4fcea880b20c7.mp4"
W, H = 1160, 720
FPS = G.FPS
DIFF_LEVEL = 12                 # 画素差がこれ以下は圧縮ノイズとみなす(0-255)
DIFF_PIXELS = 40                # 変化画素がこれ以下なら静止扱い(ポインター区間は対象外)

# ---------------- 共有ジオメトリ ----------------
# 元動画 720x1560 から切り出す範囲(ステータスバー+下部ツールバーを除く)
CROP = (0, 100, 720, 1430)                 # 720x1330
CROP_W, CROP_H = CROP[2] - CROP[0], CROP[3] - CROP[1]
STRIP = 36                                 # Dynamic Island用の上端帯
RIM, BEZEL = 3, 8
FRAME = RIM + BEZEL
PY = 26                                    # 本体の上端
PHONE_BOTTOM = H - G.CAP_BOTTOM - G.CAP_H - 16      # 字幕との間は16px
PHONE_H = PHONE_BOTTOM - PY
CH = PHONE_H - 2 * FRAME - STRIP
CW = round(CH * CROP_W / CROP_H)           # 比率を維持し歪ませない
SCREEN_W, SCREEN_H = CW, STRIP + CH
PHONE_W = SCREEN_W + 2 * FRAME
PX = 96                                    # 本体の左（設計8章: 左から96px）
SX, SY = PX + FRAME, PY + FRAME            # 画面左上
CONTENT_X, CONTENT_Y = SX, SY + STRIP      # 収録内容の左上
SCREEN_R = 40
PHONE_R = SCREEN_R + FRAME
ISL_W, ISL_H, ISL_TOP = 96, 26, 7
COL_X = PX + PHONE_W + 56                  # 右の列（見出し・手順カード）
COL_R = W - 56
assert COL_R - COL_X >= 560

TI_DARK = (98, 97, 93); TI_LIGHT = (184, 182, 176); TI_MID = (136, 134, 129)
BEZEL_C = (10, 10, 12)
ISL_RIM = (92, 95, 104); ISL_HL = (58, 60, 68)
CAM_RING = (44, 48, 62); CAM_LENS = (18, 24, 46); CAM_GLINT = (150, 170, 215)


def screen_xy(u, v):
    """収録内容上の正規化座標(u,v)をキャンバス座標へ。ポインター共通。"""
    return CONTENT_X + u * CW, CONTENT_Y + v * CH


def src_uv(x, y):
    """元動画(720x1560)のピクセル座標 -> 収録内容の正規化座標(u,v)。"""
    return (x - CROP[0]) / CROP_W, (y - CROP[1]) / CROP_H


# 手順カード（右の列）と字幕。カード: 場面 -> 手順番号（0始まり）
CARDS = ["Userscriptsを入れる", "GitHubからダウンロード", "Userscriptsフォルダに保存", "Safariで許可して同意"]
# (video, src_start, src_end, out_dur, card, files_list)  files_list: 「このiPhone内」一覧の場面（ぼかしは conceal_files_list）  ※元動画の範囲と出力秒は承認版のまま
SCENES = [
    (VID_APP, 0.2, 1.9, 1.7, 0, False),       # 0 App Store
    (VID_GH, 3.4, 5.4, 1.8, 1, False),        # 1 userscript フォルダ
    (VID_GH, 5.4, 8.8, 2.4, 1, False),        # 2 gemini-meter.user.js
    (VID_GH, 8.8, 13.2, 3.9, 1, False),       # 3 … → Download → ダウンロード
    (VID_GH, 16.9, 18.9, 1.8, 2, False),      # 4 共有 →「ファイルに保存」
    (VID_GH, 36.2, 37.6, 1.6, 2, True),       # 5 このiPhone内 → Userscripts
    (VID_GH, 37.6, 40.2, 2.0, 2, False),      # 6 「保存」
    (VID_GH, 40.2, 42.2, 1.6, 2, False),      # 7 保存名 .js
    (VID_B7, 2.2, 4.7, 2.4, 3, False),        # 8 SafariでGemini→メニュー→Userscripts
    (VID_B7, 4.7, 6.4, 1.8, 3, False),        # 9 常に許可
    (VID_B7, 6.4, 8.8, 3.3, 3, False),        # 10 このウェブサイトで常に許可→バッジ
    (VID_B7, 11.4, 13.4, 2.2, 3, False),      # 11 同意
]
NOTE_SCENES = (5, 6, 7)
CLOSE_VIDEO, CLOSE_SRC, CLOSE_DUR = VID_B7, 19.6, 1.0      # 締め: 同意後のバッジ画面
T_TITLE = 2.6                               # タイトル（完成状態で静止）
OUTRO = 62                                  # 2.48秒
# 字幕: (最初の場面, 最後の場面, 文)。最初の字幕だけタイトルの最後0.3秒から出す（2秒以上にするため）
CAPTION_GROUPS = [
    (0, 0, "Userscriptsアプリを入れる"),
    (1, 2, "GitHubでスクリプトを開く"),
    (3, 3, "メニューからダウンロード"),
    (4, 5, "「ファイルに保存」→このiPhone内"),
    (6, 7, "Userscriptsフォルダに保存"),
    (8, 9, "Safariで「常に許可」を選ぶ"),
    (10, 10, "許可するとバッジが出る"),
    (11, 12, "同意すると計測スタート"),          # 12 = 締め
]
CAPTION_LEAD = 0.3

def scene_factor(i):
    """場面 i の速度倍率 = 元動画の長さ / 出力の長さ。"""
    _,s0,e0,od,*_=SCENES[i]
    return (e0-s0)/od

def src_to_out(i,t):
    """元動画の時刻 t(秒) -> 場面 i の出力内時刻(秒)。"""
    _,s0,e0,od,*_=SCENES[i]
    return (t-s0)*od/(e0-s0)

def check_scenes():
    """同一動画で場面が重ならない・逆戻りしないことを確認する。"""
    last={}
    for i,(vid,s0,e0,od,*_) in enumerate(SCENES):
        assert s0<e0 and od>0, f"場面{i}: 範囲/出力尺が不正 {s0}-{e0} out{od}"
        if vid in last:
            pj,pe=last[vid]
            assert s0>=pe-1e-9, f"場面{i}: 元時刻 {s0} が場面{pj}の終了 {pe} より前(重なり/逆戻り)"
        last[vid]=(i,e0)
    if CLOSE_VIDEO in last:
        assert CLOSE_SRC>=last[CLOSE_VIDEO][1]-1e-9, "締めの静止フレームが逆戻りしている"
    for i, sc in enumerate(SCENES):
        if sc[5]:
            assert sc[0] == VID_GH and FILES_SRC[0] <= sc[1] and sc[2] <= FILES_SRC[1], \
                f"場面{i}: ファイル一覧のぼかし範囲 FILES_SRC に入っていない"

# タップ地点: 元動画(720x1560)の実測ピクセル座標(承認版のまま変更しない)
CLOUD = src_uv(310, 410)          # App Store クラウドDLアイコン
FOLDER = src_uv(167, 1186)        # GitHub userscript フォルダ行
FILE = src_uv(200, 930)           # gemini-meter.user.js 行
DOTS = src_uv(690, 458)           # 「...」メニュー
DOWNLOAD = src_uv(272, 316)       # メニュー内 Download
DIALOG = src_uv(556, 886)         # ダウンロード確認「ダウンロード」
DLROW = src_uv(282, 282)          # ダウンロード一覧の行
US_FOLDER = src_uv(128, 476)      # このiPhone内 Userscriptsフォルダ
SAVE = src_uv(632, 178)           # 「保存」
TITLE = src_uv(336, 148)          # ファイル名タイトル
MENU_US = src_uv(216, 814)        # Safariメニュー内 Userscripts
ALWAYS = src_uv(360, 981)         # 「常に許可...」
SITE = src_uv(360, 896)           # 「このウェブサイトで常に許可」
BADGE = src_uv(525, 450)          # 右上バッジ
AGREE = src_uv(304, 988)          # 同意ボタン
TARGETS = dict(CLOUD=CLOUD, FOLDER=FOLDER, FILE=FILE, DOTS=DOTS, DOWNLOAD=DOWNLOAD, DIALOG=DIALOG,
               DLROW=DLROW, US_FOLDER=US_FOLDER, SAVE=SAVE, TITLE=TITLE, MENU_US=MENU_US,
               ALWAYS=ALWAYS, SITE=SITE, BADGE=BADGE, AGREE=AGREE)
TARGET_SRC = dict(CLOUD=(310, 410), FOLDER=(167, 1186), FILE=(200, 930), DOTS=(690, 458), DOWNLOAD=(272, 316),
                  DIALOG=(556, 886), DLROW=(282, 282), US_FOLDER=(128, 476), SAVE=(632, 178), TITLE=(336, 148),
                  MENU_US=(216, 814), ALWAYS=(360, 981), SITE=(360, 896), BADGE=(525, 450), AGREE=(304, 988))

# 各場面のポインター: (開始位置uv, [(対象名, タップの元動画時刻秒), ...])（承認版のまま）
POINTERS = [
    ((.50, .45), [("CLOUD", 1.39)]),
    ((.30, .30), [("FOLDER", 4.39)]),
    ((.18, .74), [("FILE", 7.09)]),
    ((.88, .30), [("DOTS", 9.55), ("DOWNLOAD", 10.70), ("DIALOG", 12.55)]),
    ((.70, .45), [("DLROW", 18.22)]),
    ((.35, .20), [("US_FOLDER", 37.2)]),
    ((.30, .30), [("SAVE", 39.7)]),
    ((.80, .12), [("TITLE", 41.2)]),
    ((.60, .15), [("MENU_US", 4.49)]),
    (MENU_US, [("ALWAYS", 5.86)]),
    (ALWAYS, [("SITE", 7.94), ("BADGE", 8.65)]),
    (BADGE, [("AGREE", 12.74)]),
]
# 締め: 静止画なので出力秒で直接指定（1.0秒に詰めたので、バッジへの移動とタップ1回）
CLOSE_POINTER = (AGREE, [("BADGE", 0.62)])
assert len(POINTERS) == len(SCENES)

# ---------------- ポインター速度統一 ----------------
POINTER_SPEED=280.0     # 目標平均速度(キャンバスpx/秒)
SPEED_TOL=0.15          # 許容誤差 ±15%
ARRIVE_LEAD=0.15        # 到着はタップのこの秒数前
NEXT_GAP=0.10           # 前のタップからこの秒数以降に次の移動を開始
MIN_MOVE_PX=1.0         # これ未満の移動は移動なし(その場でタップ)扱い
EASE_TAIL=0.20          # 最後のこの割合の時間で減速
EASE_END_RATIO=0.40     # 減速後の終端速度 / 等速部の速度
RIPPLE_SEC=0.30         # タップの輪の長さ(秒)（設計 3.7: 300ms）
TAP_OUTPUT_TIMES=[]     # main() が (場面, タップ番号, 出力秒, 対象名) を詰める

def _ease_peak():
    """等速部の速度(平均速度=1としたとき)。距離=1になるよう正規化。"""
    return 1.0/(1.0-EASE_TAIL*(1.0-EASE_END_RATIO)/2.0)
assert _ease_peak()<=1.2, "ピーク速度が平均の1.2倍を超える"

def ease_s(tau):
    """正規化時間 tau(0-1) -> 正規化距離(0-1)。速度プロファイルの積分。
    0〜(1-TAIL): 速度 vp で等速、(1-TAIL)〜1: vp から vp*END_RATIO へ線形に減速。"""
    tau=min(1.0,max(0.0,tau)); vp=_ease_peak(); c=1.0-EASE_TAIL
    if tau<=c: return vp*tau
    x=tau-c
    return vp*(c+x-(1.0-EASE_END_RATIO)*x*x/(2.0*EASE_TAIL))
assert abs(ease_s(1.0)-1.0)<1e-9

def _dist(a,b): return math.hypot(b[0]-a[0],b[1]-a[1])

def build_track(label,out_dur,start_uv,taps):
    """秒単位のポインター軌跡を作る。taps=[(対象名, 出力秒)]。座標はキャンバスpx。"""
    pos=screen_xy(*start_uv); init=pos
    moves=[]; tap_list=[]; prev_tap=None
    for j,(name,tt) in enumerate(taps):
        tgt=screen_xy(*TARGETS[name])
        assert 0<tt<out_dur, f"場面{label}: タップ{j}({name}) {tt:.3f}s が場面外(0-{out_dur})"
        if prev_tap is not None:
            assert tt>prev_tap, f"場面{label}: タップ{j} が前のタップより前"
        arrive=tt-ARRIVE_LEAD
        earliest=0.0 if prev_tap is None else prev_tap+NEXT_GAP
        d=_dist(pos,tgt)
        if d>=MIN_MOVE_PX:
            dur=d/POINTER_SPEED; t0=arrive-dur; a=pos
            if t0<earliest-1e-9:
                avail=arrive-earliest
                if avail<1.0/FPS:
                    raise SystemExit(f"ERROR: 場面{label} 区間{j}({name}): 移動時間が取れない "
                                     f"(到着{arrive:.3f}s, 開始可能{earliest:.3f}s)")
                nd=avail*POINTER_SPEED; r=nd/d
                a=(tgt[0]+(pos[0]-tgt[0])*r, tgt[1]+(pos[1]-tgt[1])*r)
                assert prev_tap is None, (f"場面{label} 区間{j}({name}): 2区間目以降の開始位置寄せは"
                                          f"ポインターの瞬間移動になるため不可。場面の出力尺を伸ばすこと")
                kind="場面頭"
                print(f"  [寄せ] 場面{label} 区間{j}({name}): {kind}から間に合わないため開始位置を "
                      f"{d-nd:.1f}px 対象寄りへ (距離 {d:.1f}→{nd:.1f}px"
                      + (f", 直前位置から {_dist(pos,a):.1f}px ジャンプ)" if prev_tap is not None else ")"))
                d,dur,t0=nd,avail,earliest
            moves.append(dict(j=j,name=name,t0=t0,t1=arrive,a=a,b=tgt,dist=d))
            if j==0: init=a
        # 輪(300ms)の少なくとも前半0.16秒(承認版の波紋の長さ)は場面内で見えること
        assert tt+0.16<=out_dur, (f"場面{label} タップ{j}({name}): 波紋が場面末で切れる "
                                  f"({tt:.2f}+0.16>{out_dur})")
        tap_list.append(dict(j=j,name=name,t=tt,xy=tgt))
        pos=tgt; prev_tap=tt
    return dict(label=label,out_dur=out_dur,init=init,moves=moves,taps=tap_list)

def track_xy(tr,t):
    """出力秒 t のポインター位置(キャンバスpx)。開始前は静止、移動後は到着点で静止。"""
    pos=tr["init"]
    for m in tr["moves"]:
        if t<m["t0"]: return pos
        if t<m["t1"]:
            s=ease_s((t-m["t0"])/(m["t1"]-m["t0"]))
            return (m["a"][0]+(m["b"][0]-m["a"][0])*s, m["a"][1]+(m["b"][1]-m["a"][1])*s)
        pos=m["b"]
    return pos

def measure_move(tr,m,n=400):
    """実装した位置関数を細かくサンプルして平均速度・ピーク速度を測る。"""
    dt=(m["t1"]-m["t0"])/n
    pts=[track_xy(tr,m["t0"]+dt*i) for i in range(n)]+[m["b"]]
    steps=[_dist(p,q) for p,q in zip(pts,pts[1:])]
    return sum(steps)/(m["t1"]-m["t0"]), max(steps)/dt

def build_all_tracks():
    tracks=[]
    for i,(start_uv,taps) in enumerate(POINTERS):
        od=SCENES[i][3]; s0,e0=SCENES[i][1],SCENES[i][2]
        for name,ts in taps:
            assert s0<=ts<=e0, f"場面{i}: タップ元時刻 {ts} が範囲 {s0}-{e0} の外"
        tracks.append(build_track(i,od,start_uv,[(n,src_to_out(i,ts)) for n,ts in taps]))
    close=build_track("close",CLOSE_DUR,CLOSE_POINTER[0],CLOSE_POINTER[1])
    # 速度表
    print(f"pointer speed table (target {POINTER_SPEED:.0f}px/s ±{SPEED_TOL*100:.0f}%, "
          f"peak<=1.2x avg)")
    print("  場面   区間 対象        距離px  所要s  開始s  到着s  平均px/s  ピークpx/s")
    for tr in tracks+[close]:
        for m in tr["moves"]:
            avg,peak=measure_move(tr,m)
            print(f"  {str(tr['label']):6s} {m['j']:3d}  {m['name']:10s} {m['dist']:7.1f} "
                  f"{m['t1']-m['t0']:6.3f} {m['t0']:6.3f} {m['t1']:6.3f} {avg:9.1f} {peak:10.1f}")
            assert abs(avg/POINTER_SPEED-1.0)<=SPEED_TOL, \
                f"場面{tr['label']} 区間{m['j']}: 平均速度 {avg:.1f} が範囲外"
            assert peak<=1.2*avg*1.01, f"場面{tr['label']} 区間{m['j']}: ピーク {peak:.1f} が平均の1.2倍超"
    return tracks,close

def pointer_at(tr,t):
    """出力秒 t -> (x, y, 波紋進行度 or None, 波紋x, 波紋y)。波紋はタップ地点に固定。"""
    x,y=track_xy(tr,t)
    ripple=None; rx,ry=x,y
    for tp in tr["taps"]:
        dt=t-tp["t"]
        if 0<=dt<RIPPLE_SEC:
            ripple=dt/RIPPLE_SEC; rx,ry=tp["xy"]
    return x,y,ripple,rx,ry


def draw_pointer(img, tr, t, k=1.0):
    """ポインターは毎フレーム1つだけ描く(残像なし)。見た目は共通部品（設計 3.7 のタップ）。"""
    x, y = track_xy(tr, t)
    since, txy = None, None
    for tp in tr["taps"]:
        if 0 <= t - tp["t"] < 1.0:
            since, txy = t - tp["t"], tp["xy"]
    G.draw_touch(img, x, y, since, k, txy)


# ---------------- iPhoneフレーム(静的部分は1回だけ生成) ----------------
_cache = {}


def phone_body():
    """影+側面ボタン+チタニウム縁+黒ベゼル（RGBA、キャンバスと同じ大きさ）。"""
    if "body" in _cache:
        return _cache["body"]
    lay = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    G.draw_shadow(lay, (PX, PY, PX + PHONE_W, PY + PHONE_H), PHONE_R, 1.0, blur=16, dy=10)
    d = ImageDraw.Draw(lay)

    def btn(x0, x1, y0, y1):
        d.rounded_rectangle([x0, y0, x1, y1], radius=2, fill=TI_MID + (255,), outline=TI_DARK + (255,))
    L0, L1 = PX - 3, PX + 4
    btn(L0, L1, PY + 104, PY + 130)
    btn(L0, L1, PY + 156, PY + 202)
    btn(L0, L1, PY + 214, PY + 260)
    R0, R1 = PX + PHONE_W - 4, PX + PHONE_W + 3
    btn(R0, R1, PY + 172, PY + 252)
    x0, y0, x1, y1 = PX, PY, PX + PHONE_W - 1, PY + PHONE_H - 1
    d.rounded_rectangle([x0, y0, x1, y1], radius=PHONE_R, fill=TI_DARK + (255,))
    d.rounded_rectangle([x0 + 1, y0 + 1, x1 - 1, y1 - 1], radius=PHONE_R - 1, fill=TI_LIGHT + (255,))
    d.rounded_rectangle([x0 + 2, y0 + 2, x1 - 2, y1 - 2], radius=PHONE_R - 2, fill=TI_MID + (255,))
    d.rounded_rectangle([x0 + RIM, y0 + RIM, x1 - RIM, y1 - RIM], radius=PHONE_R - RIM, fill=BEZEL_C + (255,))
    _cache["body"] = lay
    return lay


def screen_mask():
    if "mask" not in _cache:
        m = Image.new("L", (SCREEN_W, SCREEN_H), 0)
        ImageDraw.Draw(m).rounded_rectangle([0, 0, SCREEN_W - 1, SCREEN_H - 1], radius=SCREEN_R, fill=255)
        _cache["mask"] = m
    return _cache["mask"]


def island_layer():
    if "island" in _cache:
        return _cache["island"]
    S = 4; pad = 2
    w, h = (ISL_W + 2 * pad) * S, (ISL_H + 2 * pad) * S
    lay = Image.new("RGBA", (w, h), (0, 0, 0, 0)); d = ImageDraw.Draw(lay)
    o = int(0.5 * S)
    d.rounded_rectangle([o, o, w - 1 - o, h - 1 - o], radius=(ISL_H // 2 + pad) * S - o, fill=ISL_RIM + (255,))
    x0, y0 = pad * S, pad * S; x1, y1 = w - 1 - pad * S, h - 1 - pad * S
    d.rounded_rectangle([x0, y0, x1, y1], radius=ISL_H // 2 * S, fill=(0, 0, 0, 255))
    r = ISL_H // 2 * S
    d.line([(x0 + r, y0 + S), (x1 - r, y0 + S)], fill=ISL_HL + (255,), width=S)
    cx, cy = x1 - 14 * S, (y0 + y1) / 2
    d.ellipse([cx - 6 * S, cy - 6 * S, cx + 6 * S, cy + 6 * S], fill=CAM_RING + (255,))
    d.ellipse([cx - 4 * S, cy - 4 * S, cx + 4 * S, cy + 4 * S], fill=CAM_LENS + (255,))
    d.ellipse([cx - 2.6 * S, cy - 2.6 * S, cx - 0.6 * S, cy - 0.6 * S], fill=CAM_GLINT + (255,))
    lay = lay.resize((ISL_W + 2 * pad, ISL_H + 2 * pad), Image.LANCZOS)
    _cache["island"] = (lay, pad)
    return _cache["island"]


def render_screen(phone_im):
    """上端帯(内容最上部の色)+Dynamic Island+収録内容。時刻・電池は描かない。"""
    top = phone_im.crop((0, 0, phone_im.width, 8)).resize((1, 1), Image.BOX).getpixel((0, 0))
    scr = Image.new("RGB", (SCREEN_W, SCREEN_H), top)
    scr.paste(phone_im.resize((CW, CH), Image.LANCZOS), (0, STRIP))
    lay, pad = island_layer()
    ix = (SCREEN_W - ISL_W) // 2
    scr.paste(lay, (ix - pad, ISL_TOP - pad), lay)
    return scr


def phone_layer(phone_im):
    lay = phone_body().copy()
    lay.paste(render_screen(phone_im), (SX, SY), screen_mask())
    return lay


# ---------------- 素材処理 ----------------
def blur_region(im,box,block=22):
    x0,y0,x1,y1=box; reg=im.crop(box)
    small=reg.resize((max(1,(x1-x0)//block),max(1,(y1-y0)//block)),Image.BILINEAR)
    im.paste(small.resize((x1-x0,y1-y0),Image.BILINEAR).filter(ImageFilter.GaussianBlur(8)),(x0,y0))

def extract(video,src_start,src_end,out_dur,blur,tag):
    """元動画 src_start〜src_end を出力 out_dur 秒に伸縮して FPS で取り出す。
    -t は出力側の長さ。setpts の倍率 (src_end-src_start)/out_dur により、
    出力 out_dur 秒がちょうど元動画 src_start〜src_end に対応する。"""
    d=WORK/tag; d.mkdir(parents=True,exist_ok=True)
    factor=(src_end-src_start)/out_dur
    subprocess.run(["ffmpeg","-y","-loglevel","error","-ss",f"{src_start:.3f}","-i",str(video),
        "-t",f"{out_dur:.3f}","-vf",f"setpts=PTS/{factor:.6f},fps={FPS}",
        "-q:v","2",str(d/"%04d.jpg")],check=True)
    frames=[]
    for k,p in enumerate(sorted(d.glob("*.jpg"))):
        im=Image.open(p).convert("RGB")  # 720x1560
        conceal_avatar(im)
        if video==VID_GH: conceal_github(im)
        src_t=src_start+(k/FPS)*factor   # このフレームの元動画時刻
        if video==VID_GH and FILES_SRC[0]<=src_t<=FILES_SRC[1]:
            # 「このiPhone内」一覧（スクロール中・Userscriptsへの切替中を含む）:
            # Userscriptsのマスだけ残し、他のファイル名・フォルダ名はすべてぼかす
            conceal_files_list(im)
        frames.append(im.crop(CROP))  # ステータスバー+Safariツールバー切り落とし
    exp=round(out_dur*FPS)
    if abs(len(frames)-exp)>1:
        print(f"  [注意] {tag}: フレーム数 {len(frames)} (期待 {exp})")
    if not frames: raise SystemExit(f"ERROR: {tag}: フレームが取れない")
    return frames


# GitHub画面のアカウント名（リポジトリ所有者の行・コミットの作者）とアカウントのアイコンをぼかす。
# アイコン（紫の模様）を色で見つけ、そこから実測した位置関係で名前の範囲を決める。
# 右上の大きいアイコンの上端y -> その画面のコミット行のアイコン上端y（暗く被さって見つからない時に使う）
GH_COMMIT_BY_TOP = {223: 584, 253: 656}
GH_HITS = [0]


def _purple_blobs(im):
    from scipy import ndimage
    a = np.asarray(im).astype(int)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    m = (b > 1.35 * r + 8) & (b > 1.7 * g + 8) & (r > g + 3) & (b > 35)
    lab, n = ndimage.label(ndimage.binary_closing(m, iterations=3))
    out = []
    for i, sl in enumerate(ndimage.find_objects(lab)):
        h, w = sl[0].stop - sl[0].start, sl[1].stop - sl[1].start
        if (lab[sl] == i + 1).sum() > 40 and 18 <= h <= 60 and 6 <= w <= 60:
            out.append((sl[1].start, sl[0].start, w, h))
    return out


def conceal_github(im):
    boxes = []
    small = [bb for bb in _purple_blobs(im) if bb[3] < 40]
    big = [bb for bb in _purple_blobs(im) if bb[3] >= 40 and bb[0] > 600]
    for x, y, w, h in small:                       # コミット行: アイコン＋「hann451」
        boxes.append((max(0, x - 6), y - 6, x + 200, y + h + 6))
    for x, y, w, h in big:                         # 右上のアイコン＋上の行の所有者名
        boxes.append((630, y - 8, 700, y + 58))
        boxes.append((96, y - 12, 232, y + 22))
        if not small:
            key = min(GH_COMMIT_BY_TOP, key=lambda k: abs(k - y))
            if abs(key - y) <= 6:
                cy = GH_COMMIT_BY_TOP[key]
                boxes.append((16, cy - 6, 222, cy + 36))
    for bx in boxes:
        blur_region(im, bx, block=10)
    if boxes:
        GH_HITS[0] += 1


# 「このiPhone内」一覧のぼかし。一覧はスクロールし、Userscriptsへ横に切り替わるので、
# 位置を決め打ちにせず、Userscriptsフォルダのアイコンを画像照合で探してそのマスだけ残す。
FILES_SRC = (36.0, 38.6)          # 元動画でこの一覧が映る時間帯（余裕を持たせた範囲）
US_ICON_SRC = ("s5", 30, (56, 416, 200, 536))   # 照合用: 場面5の30枚目でのUserscriptsアイコン（実測位置, 4の倍数に揃える）
US_SSD_MAX = 60    # スクロールが止まった時だけ一致とみなす（スクロール中は一覧ごとぼかし、ちらつきを防ぐ）
US_TILE = (-22, -12, 165, 222)    # アイコン左上からのマスの範囲（アイコン＋名前＋項目数）
FILES_HITS = [0, 0]               # [一覧としてぼかした枚数, うちUserscriptsを残せた枚数]
_US_TMPL = []


def _gray4(im):
    return np.asarray(im.convert("L").resize((im.width // 4, im.height // 4), Image.BOX), dtype=np.float64)


def _us_template():
    if not _US_TMPL:
        tag, k, box = US_ICON_SRC
        icon = Image.open(WORK / tag / f"{k:04d}.jpg").convert("RGB").crop(box)
        c = np.asarray(icon.crop((40, 30, 105, 90))).mean()      # 中央の白いバッジ
        assert c > 170, f"Userscriptsアイコンの照合用画像がずれている (中央の明るさ {c:.0f})"
        _US_TMPL.append(_gray4(icon))
    return _US_TMPL[0]


def _find_us_icon(im):
    """Userscriptsアイコンの左上(元動画座標)。見つからなければ None。"""
    from scipy.signal import fftconvolve
    I, T = _gray4(im), _us_template()
    th, tw = T.shape
    ones = np.ones_like(T)
    s_ii = fftconvolve(I * I, ones, mode="valid")
    s_it = fftconvolve(I, T[::-1, ::-1], mode="valid")
    ssd = (s_ii - 2 * s_it + (T * T).sum()) / T.size
    y, x = np.unravel_index(np.argmin(ssd), ssd.shape)
    _find_us_icon.last = float(ssd[y, x])
    return (x * 4, y * 4) if ssd[y, x] < US_SSD_MAX else None


def _has_folders(im):
    a = np.asarray(im.crop((0, 190, 720, 1360))).astype(int)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    return int(((b > 200) & (g > 150) & (r < 140) & (b - r > 90)).sum()) > 1500   # 水色のフォルダ


def conceal_files_list(im):
    if not _has_folders(im):
        return
    FILES_HITS[0] += 1
    keep = None
    pos = _find_us_icon(im)
    box0 = US_ICON_SRC[2]
    if pos and abs(pos[0] - box0[0]) > 8 or pos and abs(pos[1] - box0[1]) > 8:
        pos = None     # スクロール途中の一瞬の一致は使わない（静止位置の時だけ残す＝ちらつき防止）
    if pos:
        x, y = pos
        keep = (max(0, x + US_TILE[0]), max(190, y + US_TILE[1]), x + US_TILE[2], y + US_TILE[3])
        FILES_HITS[1] += 1
    snap = im.copy()
    blur_region(im, (0, 190, 720, 1420))
    if keep and keep[2] > keep[0] and keep[3] > keep[1]:
        im.paste(snap.crop(keep), keep[:2])


AVATAR_C, AVATAR_R = (669, 366), 38      # Gemini右上のアカウント画像（元動画で実測）
AVATAR_HITS = [0]


def conceal_avatar(im):
    """青い縁の丸（アカウント画像）があれば、黒地に灰色の丸で置き換える。暗く被せた画面でも同じ明るさに合わせる。"""
    a = np.asarray(im)
    cx, cy = AVATAR_C
    ring = []
    for k in range(24):
        ang = 2 * math.pi * k / 24
        x, y = int(cx + 34 * math.cos(ang)), int(cy + 34 * math.sin(ang))
        r, g, b = a[y, x, :3].astype(int)
        ring.append((b > 80 and b > r + 40, b))
    hits = [b for ok, b in ring if ok]
    if len(hits) >= 10:
        k = min(1.0, (sum(hits) / len(hits)) / 235)
        d = ImageDraw.Draw(im)
        d.ellipse([cx - 43, cy - 43, cx + 43, cy + 43], fill=(0, 0, 0))
        d.ellipse([cx - 26, cy - 26, cx + 26, cy + 26], fill=tuple(int(v * k) for v in (95, 99, 104)))
        AVATAR_HITS[0] += 1


# ---------------- 右の列（見出し＋手順カード） ----------------
HEAD = "iPhoneでも、Safariで。"
CARD_W, CARD_H, CARD_GAP = COL_R - COL_X, 72, 16


def head_size():
    for s in range(64, 40, -2):
        if G.text_width(HEAD, s) <= COL_R - COL_X:
            return s
    return 40


def col_layout():
    hs = head_size()
    total = hs * 1.25 + 20 + 26 * 1.5 + 28 + 4 * CARD_H + 3 * CARD_GAP + 16 + 64
    y0 = (PHONE_BOTTOM + PY) / 2 - total / 2
    return dict(hs=hs, head_y=y0 + hs * 0.62, sub_y=y0 + hs * 1.25 + 20 + 13,
                cards_y=y0 + hs * 1.25 + 20 + 26 * 1.5 + 28)


@G.lru_cache(maxsize=None)
def card_sprite(i, state):
    """state: title（タイトル: 全部同じ強さ）/ active / done / todo。"""
    sh, spad = G.shadow_sprite(CARD_W, CARD_H, 16, blur=10)
    card = Image.new("RGBA", sh.size, (0, 0, 0, 0))
    card.alpha_composite(G.with_alpha(sh, 1.0 if state in ("active", "title") else 0.5), (0, 5))
    d = ImageDraw.Draw(card)
    fill = (255, 255, 255, 255) if state in ("active", "title", "done") else (255, 255, 255, 150)
    d.rounded_rectangle([spad, spad, spad + CARD_W - 1, spad + CARD_H - 1], radius=16, fill=fill)
    if state == "active":
        d.rounded_rectangle([spad, spad, spad + 5, spad + CARD_H - 1], radius=2, fill=G.INK + (255,))
    ccx, ccy = spad + 24 + 16, spad + CARD_H / 2
    if state == "done":
        d.ellipse([ccx - 16, ccy - 16, ccx + 16, ccy + 16], fill=G.CHECK + (255,))
        d.line([(ccx - 7, ccy), (ccx - 2, ccy + 5), (ccx + 8, ccy - 6)], fill=(255, 255, 255, 255), width=3,
               joint="curve")
    else:
        dark = state in ("active",)
        d.ellipse([ccx - 16, ccy - 16, ccx + 16, ccy + 16],
                  fill=(G.INK if dark else (232, 238, 234)) + (255,))
        d.text((ccx, ccy), str(i + 1), font=G.font(20),
               fill=((255, 255, 255) if dark else (G.INK if state == "title" else G.SUB)) + (255,), anchor="mm")
    color = G.SUB if state == "todo" else G.INK
    ts = G.text_sprite(CARDS[i], 30, color, True)
    assert ts.width <= CARD_W - 90, f"カードの文字が長い: {CARDS[i]}"
    card.alpha_composite(ts, (spad + 72 - 2, int(spad + (CARD_H - ts.height) / 2)))
    return card, spad


@G.lru_cache(maxsize=None)
def note_sprite():
    w, h = CARD_W, 64
    sh, spad = G.shadow_sprite(w, h, 14, blur=8)
    sp = Image.new("RGBA", sh.size, (0, 0, 0, 0))
    sp.alpha_composite(G.with_alpha(sh, 0.6), (0, 4))
    d = ImageDraw.Draw(sp)
    d.rounded_rectangle([spad, spad, spad + w - 1, spad + h - 1], radius=14, fill=(255, 255, 255, 255))
    t1 = G.text_sprite("注意", 22, G.INK, True)
    t2 = G.text_sprite("保存名は .js で終わること（.user なら .js を足す）", 22, G.SUB, False)
    assert 24 + t1.width + 12 + t2.width <= w, "注意の文が長い"
    sp.alpha_composite(t1, (spad + 22, int(spad + (h - t1.height) / 2)))
    sp.alpha_composite(t2, (spad + 22 + t1.width + 8, int(spad + (h - t2.height) / 2)))
    return sp, spad


def col_parts(card_states, note=False):
    """右の列の部品 [(sprite, x, y)]。card_states は4枚分の state。"""
    L = col_layout()
    parts = [(G.text_sprite(HEAD, L["hs"], G.INK, True), COL_X - 2, None, L["head_y"]),
             (G.text_sprite("Userscriptsで動きます・数値はすべて推定値", 24, G.SUB, False), COL_X - 2, None, L["sub_y"])]
    out = [(sp, x, yc - sp.height / 2) for sp, x, _, yc in parts]
    for i, st in enumerate(card_states):
        sp, spad = card_sprite(i, st)
        out.append((sp, COL_X - spad, L["cards_y"] + i * (CARD_H + CARD_GAP) - spad))
    if note:
        sp, spad = note_sprite()
        out.append((sp, COL_X - spad, L["cards_y"] + 4 * (CARD_H + CARD_GAP) - spad))
    return out


def states_for(card):
    return tuple("done" if i < card else ("active" if i == card else "todo") for i in range(4))


TITLE_STATES = ("title",) * 4


def compose(phone_im, card, note=False, track=None, t=0.0, all_done=False):
    img = G.new_canvas(W, H)
    G.blit(img, phone_layer(phone_im), 0, 0)
    if track is not None:
        draw_pointer(img, track, t)
    st = ("done",) * 4 if all_done else (TITLE_STATES if card is None else states_for(card))
    for sp, x, y in col_parts(st, note):
        G.blit(img, sp, x, y)
    return img


# ---------------- 静止フレーム間引き ----------------
def pointer_state(tr, t):
    x, y = track_xy(tr, t)
    tap = None
    for tp in tr["taps"]:
        if 0 <= t - tp["t"] < RIPPLE_SEC:
            tap = round(t - tp["t"], 3)
    return (round(x, 1), round(y, 1), tap)


def frame_changed(a, b):
    d = ImageChops.difference(a, b).convert("L").point(lambda x: 255 if x > DIFF_LEVEL else 0)
    return d.histogram()[255] > DIFF_PIXELS


def main():
    check_scenes()
    tracks, close_track = build_all_tracks()
    if WORK.exists():
        shutil.rmtree(WORK)
    WORK.mkdir(parents=True)
    print("geometry: phone", (PX, PY, PHONE_W, PHONE_H), "screen", (SX, SY, SCREEN_W, SCREEN_H),
          "content", (CONTENT_X, CONTENT_Y, CW, CH))
    # 1. 場面ごとに「素材コマ（キャンバス合成前の画面）」を並べる。静止判定は旧版と同じ（画面の差分、
    #    ポインター区間は固定）。ここで決めた静止は、そのまま前のコマを繰り返す。
    plan = []        # (phone_im, card, note, track, t, all_done, caption_time)
    t_out = 0.0
    title_frame = extract(CLOSE_VIDEO, CLOSE_SRC, CLOSE_SRC + 0.2, 0.2, False, "title")[0]
    n_title = round(T_TITLE * FPS)
    for k in range(n_title):
        plan.append((title_frame, None, False, None, 0.0, False))
    starts = []
    for i, (vid, s0, e0, od, card, blur) in enumerate(SCENES):
        frames = extract(vid, s0, e0, od, blur, f"s{i}")
        starts.append(len(plan))
        for k, fr in enumerate(frames):
            plan.append((fr, card, i in NOTE_SCENES, tracks[i], k / FPS, False))
    fr = extract(CLOSE_VIDEO, CLOSE_SRC, CLOSE_SRC + 0.2, 0.2, False, "end")[0]
    starts.append(len(plan))
    n_close = round(CLOSE_DUR * FPS)
    for k in range(n_close):
        plan.append((fr, 3, False, close_track, k / FPS, k >= n_close // 2 + 4))
    outro_start = len(plan)
    total = outro_start + OUTRO
    # タップの出力時刻（GIF上の秒）
    rows = []
    for i, tr in enumerate(tracks + [close_track]):
        base = starts[i] / FPS
        for tp in tr["taps"]:
            f = math.ceil((base + tp["t"]) * FPS - 1e-9)
            p = track_xy(tr, f / FPS - base)
            q = tp["xy"]
            assert math.dist(p, q) < 0.01, f"{tp['name']}: pointer != target"
            assert SX <= q[0] <= SX + SCREEN_W and SY <= q[1] <= SY + SCREEN_H
            sx, sy = TARGET_SRC[tp["name"]]
            rows.append(f"scene {str(tr['label']):5s} {tp['name']:10s} src=({sx},{sy}) t={base + tp['t']:6.2f}s "
                        f"frame={f:3d} center=({q[0]:7.2f},{q[1]:7.2f}) pointer=({p[0]:7.2f},{p[1]:7.2f}) "
                        f"delta=({p[0] - q[0]:.2f},{p[1] - q[1]:.2f})")
    G.update_targets(f"install-safari (1160x720, {FPS}fps)",
                     ["# 元動画(720x1560)の実測 -> src_uv() -> screen_xy()。タップが始まる最初のコマでポインター中心と比較",
                      f"# content=({CONTENT_X},{CONTENT_Y},{CW}x{CH})"] + rows)
    for r in rows:
        print(" ", r)
    # 字幕
    cap_items = []
    for a, b, text in CAPTION_GROUPS:
        t0 = starts[a] / FPS - (CAPTION_LEAD if a == 0 else 0)
        t1 = (starts[b + 1] if b + 1 < len(starts) else outro_start) / FPS
        cap_items.append((t0, t1, text))
    captions = G.Captions(cap_items, W, H)
    print("captions:", " | ".join(f"{a:.2f}-{b:.2f} {c}" for a, b, c in cap_items))

    # 2. 描画。静止（画面の差がノイズ以下・ポインター固定）は、前のコマの素材をそのまま使う
    sink = G.FrameSink(WORK / "out")
    first = None
    last_src = None
    last_ps = None
    check = WORK / "check"
    check.mkdir()
    for f in range(total):
        t = f / FPS
        if f < outro_start:
            ph, card, note, tr, tl, done = plan[f]
            if tr is not None:
                ps = pointer_state(tr, tl)
                pinned = (ps != last_ps) or (ps[2] is not None)
                last_ps = ps
            else:
                pinned = False
            if last_src is not None and not pinned and f not in starts and not frame_changed(ph, last_src):
                ph = last_src
            last_src = ph
            img = compose(ph, card, note, tr, tl, done)
            fade = 1.0
        else:
            img = G.new_canvas(W, H)
            tl = (f - outro_start) / FPS
            fade = 1 - G.ENTER(G.prog(tl, 0, 0.2))
            if fade > 0.001:
                ph, card, note, tr, tl2, done = plan[outro_start - 1]
                lay = compose(ph, card, note, None, 0, done)
                G.blit(img, lay, 0, 0, fade)
            G.draw_outro(img, tl, OUTRO / FPS, compact=True)
            if f >= total - 13:
                te = (f - (total - 13)) / FPS
                a, dy = G.enter(te, 0.0, 0.28, 12)
                G.blit(img, phone_layer(title_frame), 0, dy, a)
                for k, (sp, x, y) in enumerate(col_parts(TITLE_STATES)):
                    a, dy = G.enter(te, 0.04 * min(k, 5), 0.28, 12)
                    G.blit(img, sp, x, y + dy, a)
        captions.draw(img, t)
        out = img.convert("RGB")
        if f == 0:
            first = np.asarray(out)
        if f in starts or f in (total - 1, outro_start + 30) or (f % 25 == 0):
            out.save(check / f"{f:04d}.png")
        sink.add(out)
    sd = np.abs(first.astype(int) - np.asarray(out).astype(int))
    print(f"loop seam: last vs first max diff {sd.max()}")
    assert sd.max() <= 2
    print("avatar concealed in", AVATAR_HITS[0], "source frames; GitHub account name blurred in",
          GH_HITS[0], "source frames; file list blurred in", FILES_HITS[0],
          "frames (Userscripts tile kept in", FILES_HITS[1], ")")
    G.write_gif(sink, ROOT / "install-safari.gif", keep_colors=[G.INK, G.SUB, G.WHITE, G.CHECK, G.PRODUCT])
    print(f"title {T_TITLE:.2f}s, scenes {starts[0] / FPS:.2f}-{outro_start / FPS:.2f}s, outro {OUTRO / FPS:.2f}s, "
          f"total {total / FPS:.2f}s")


if __name__ == "__main__":
    main()
