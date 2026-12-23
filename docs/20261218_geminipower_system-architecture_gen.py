# Gemini電力メーター システム構成図（16:9, 1920x1080）
# 使い方: python3 20261218_geminipower_system-architecture_gen.py <out.svg> <out.png>
# SVGとPNGを同じ座標から同時に描く（PNGはPillowで2倍解像度）。
# アイコンは自作の簡易図形。公式ロゴに差し替える場合は SVG 内の <g id="icon-..."> を置き換える。
import math, sys
from PIL import Image, ImageDraw, ImageFont

W, H, S = 1920, 1080, 2
FONT = '"Noto Sans JP","Noto Sans CJK JP","Hiragino Sans","Hiragino Kaku Gothic ProN","Yu Gothic","Meiryo","IPAPGothic",sans-serif'
FONT_FILE = '/usr/share/fonts/opentype/ipafont-gothic/ipagp.ttf'
svg = []
img = Image.new('RGB', (W*S, H*S), '#FFFFFF')
dr = ImageDraw.Draw(img)
_fc = {}
def font(size):
    if size not in _fc: _fc[size] = ImageFont.truetype(FONT_FILE, round(size*S))
    return _fc[size]
def esc(s): return s.replace('&','&amp;').replace('<','&lt;').replace('>','&gt;')
def tw(s, size): return font(size).getlength(s)/S

# ---------- primitives (SVG + PNG) ----------
def sp(v): return round(v*S)
def rect(x, y, w, h, r=0, fill=None, stroke=None, sw=1.5, dash=None, gid=None):
    a = f' stroke="{stroke}" stroke-width="{sw}"' if stroke else ''
    if dash: a += f' stroke-dasharray="{dash[0]} {dash[1]}"'
    svg.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{fill or "none"}"{a}/>')
    if fill: dr.rounded_rectangle([sp(x), sp(y), sp(x+w), sp(y+h)], radius=sp(r), fill=fill)
    if stroke:
        if dash: dashed(rr_points(x, y, w, h, r), stroke, sw, dash)
        else: dr.rounded_rectangle([sp(x), sp(y), sp(x+w), sp(y+h)], radius=sp(r), outline=stroke, width=max(1, sp(sw)))
def rr_points(x, y, w, h, r):
    pts = []
    for cx, cy, a0 in [(x+w-r, y+r, -90), (x+w-r, y+h-r, 0), (x+r, y+h-r, 90), (x+r, y+r, 180)]:
        for k in range(0, 91, 10):
            t = math.radians(a0+k); pts.append((cx+r*math.cos(t), cy+r*math.sin(t)))
    pts.append(pts[0]); return pts
def dashed(pts, color, sw, dash):
    on, off = dash; pos = 0.0; draw_on = True; left = on
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        L = math.hypot(x1-x0, y1-y0); t = 0.0
        while L > 0 and t < L:
            step = min(left, L-t)
            if draw_on:
                a = (x0+(x1-x0)*t/L, y0+(y1-y0)*t/L); b = (x0+(x1-x0)*(t+step)/L, y0+(y1-y0)*(t+step)/L)
                dr.line([sp(a[0]), sp(a[1]), sp(b[0]), sp(b[1])], fill=color, width=max(1, sp(sw)))
            t += step; left -= step
            if left <= 1e-9: draw_on = not draw_on; left = on if draw_on else off
def line(pts, color, sw=2, dash=None):
    d = ' '.join(f'{p[0]:.1f},{p[1]:.1f}' for p in pts)
    a = f' stroke-dasharray="{dash[0]} {dash[1]}"' if dash else ''
    svg.append(f'<polyline points="{d}" fill="none" stroke="{color}" stroke-width="{sw}" stroke-linejoin="round" stroke-linecap="round"{a}/>')
    if dash: dashed(pts, color, sw, dash)
    else: dr.line([(sp(p[0]), sp(p[1])) for p in pts], fill=color, width=max(1, sp(sw)), joint='curve')
def poly(pts, fill, stroke=None, sw=1.5):
    d = ' '.join(f'{p[0]:.1f},{p[1]:.1f}' for p in pts)
    a = f' stroke="{stroke}" stroke-width="{sw}" stroke-linejoin="round"' if stroke else ''
    svg.append(f'<polygon points="{d}" fill="{fill or "none"}"{a}/>')
    dr.polygon([(sp(p[0]), sp(p[1])) for p in pts], fill=fill, outline=stroke, width=max(1, sp(sw)) if stroke else 1)
def circle(cx, cy, r, fill=None, stroke=None, sw=1.5):
    a = f' stroke="{stroke}" stroke-width="{sw}"' if stroke else ''
    svg.append(f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="{fill or "none"}"{a}/>')
    dr.ellipse([sp(cx-r), sp(cy-r), sp(cx+r), sp(cy+r)], fill=fill, outline=stroke, width=max(1, sp(sw)) if stroke else 1)
def text(x, y, s, size=16, weight='normal', fill='#1F2937', anchor='start'):
    svg.append(f'<text x="{x:.1f}" y="{y:.1f}" font-size="{size}" font-weight="{weight}" fill="{fill}" text-anchor="{anchor}">{esc(s)}</text>')
    an = {'start': 'ls', 'middle': 'ms', 'end': 'rs'}[anchor]
    kw = dict(stroke_width=max(1, round(size*S*0.03)), stroke_fill=fill) if weight == 'bold' else {}
    dr.text((sp(x), sp(y)), s, font=font(size), fill=fill, anchor=an, **kw)
def group(gid): svg.append(f'<g id="{gid}">')
def end(): svg.append('</g>')

# ---------- icons (自作の簡易図形。公式ロゴではない) ----------
def tile(cx, cy, s, bg, border):
    rect(cx-s/2, cy-s/2, s, s, s*0.22, '#FFFFFF', border, 2)
    rect(cx-s/2+5, cy-s/2+5, s-10, s-10, s*0.18, bg)
def ic_browser(cx, cy, s, color, bg, gid, label):
    group(gid); tile(cx, cy, s, bg, color)
    x0, y0, w, h = cx-s*0.32, cy-s*0.24, s*0.64, s*0.48
    rect(x0, y0, w, h, 4, '#FFFFFF', color, 2.2)
    line([(x0, y0+h*0.28), (x0+w, y0+h*0.28)], color, 2)
    for i in range(3): circle(x0+7+i*7, y0+h*0.14, 2.2, color)
    pass
    end()
def ic_puzzle(cx, cy, s, color, bg, gid):
    group(gid); tile(cx, cy, s, bg, color)
    q = s*0.18
    rect(cx-q*1.3, cy-q, q*2.2, q*2.2, 3, color)
    circle(cx-q*0.2, cy-q*1.05, q*0.55, color)
    circle(cx+q*0.95, cy+q*0.1, q*0.55, color)
    end()
def ic_chat(cx, cy, s, color, bg, gid, letter='G'):
    group(gid); tile(cx, cy, s, bg, color)
    x0, y0, w, h = cx-s*0.3, cy-s*0.25, s*0.6, s*0.42
    rect(x0, y0, w, h, 8, color)
    poly([(x0+w*0.25, y0+h-1), (x0+w*0.45, y0+h-1), (x0+w*0.2, y0+h+s*0.12)], color)
    text(cx, y0+h*0.75, letter, s*0.26, 'bold', '#FFFFFF', 'middle')
    end()
def ic_code(cx, cy, s, color, bg, gid):
    group(gid); tile(cx, cy, s, bg, color)
    q = s*0.14
    line([(cx-q*0.6, cy-q*1.2), (cx-q*1.8, cy), (cx-q*0.6, cy+q*1.2)], color, 3.2)
    line([(cx+q*0.6, cy-q*1.2), (cx+q*1.8, cy), (cx+q*0.6, cy+q*1.2)], color, 3.2)
    line([(cx+q*0.35, cy-q*1.4), (cx-q*0.35, cy+q*1.4)], color, 3.2)
    end()
def ic_phone(cx, cy, s, color, bg, gid):
    group(gid); tile(cx, cy, s, bg, color)
    w, h = s*0.36, s*0.6
    rect(cx-w/2, cy-h/2, w, h, 6, '#FFFFFF', color, 2.4)
    line([(cx-w*0.18, cy-h/2+6), (cx+w*0.18, cy-h/2+6)], color, 2.4)
    end()
def ic_server(cx, cy, s, color, bg, gid):
    group(gid); tile(cx, cy, s, bg, color)
    w, h = s*0.56, s*0.15
    for i in range(3):
        y = cy - h*1.65 + i*h*1.15
        rect(cx-w/2, y, w, h, 3, '#FFFFFF', color, 2)
        circle(cx+w/2-8, y+h/2, 2.4, color)
        line([(cx-w/2+7, y+h/2), (cx-w/2+22, y+h/2)], color, 2)
    end()
def bolt(x, y, s, color):
    poly([(x+s*0.55, y), (x+s*0.1, y+s*0.58), (x+s*0.45, y+s*0.58), (x+s*0.3, y+s), (x+s*0.85, y+s*0.36), (x+s*0.5, y+s*0.36)], color)
def shield(cx, cy, s, color):
    poly([(cx, cy-s*0.5), (cx+s*0.42, cy-s*0.32), (cx+s*0.38, cy+s*0.12), (cx, cy+s*0.5), (cx-s*0.38, cy+s*0.12), (cx-s*0.42, cy-s*0.32)], color)
    line([(cx-s*0.18, cy), (cx-s*0.03, cy+s*0.15), (cx+s*0.2, cy-s*0.15)], '#FFFFFF', 3.4)
def num(cx, cy, n, color, r=14):
    circle(cx, cy, r, color); text(cx, cy+r*0.42, str(n), r*1.15, 'bold', '#FFFFFF', 'middle')
def badge(x, y, s, txt='4.3Wh・18回'):
    w = tw(txt, s) + s*2.6
    rect(x-w, y, w, s*1.8, s*0.9, '#FACC15', '#CA8A04', 1.2)
    bolt(x-w+s*0.55, y+s*0.35, s*1.1, '#1F2937')
    text(x-s*0.7, y+s*1.3, txt, s, 'bold', '#1F2937', 'end')

def head(px, py, dx, dy, color, size=14):
    L = math.hypot(dx, dy); ux, uy = dx/L, dy/L
    bx, by = px-ux*size, py-uy*size; nx, ny = -uy*size*0.55, ux*size*0.55
    poly([(px, py), (bx+nx, by+ny), (bx-nx, by-ny)], color)
def arrow(pts, color, sw=4, dash=None, hs=16):
    p = [list(q) for q in pts]
    (ax, ay), (bx, by) = p[-2], p[-1]; L = math.hypot(bx-ax, by-ay)
    p[-1] = [bx-(bx-ax)/L*(hs-2), by-(by-ay)/L*(hs-2)]
    line(p, color, sw, dash); head(bx, by, bx-ax, by-ay, color, hs)

C_SEND, C_BACK, C_FUT = '#D97706', '#0F766E', '#6B7280'
INK, SUB, MUTED = '#111827', '#374151', '#6B7280'

# ---------- header ----------
rect(0, 0, W, H, 0, '#FFFFFF')
text(60, 68, 'Gemini電力メーター　システム構成図', 38, 'bold', INK)
text(60, 108, '送信を検知 → 推定Whを計算 → GASサーバーで集計 → PC・スマホの両方に反映（同じアカウントで合算）', 21, 'normal', SUB)
text(W-60, 68, 'SD PBL「AIの省エネ化」', 20, 'bold', '#2B59C3', 'end')
line([(60, 132), (W-60, 132)], '#E5E7EB', 1.5)

# ---------- 端末ボックス ----------
def device(x, y, w, h, title, sub, theme, icons, steps, foot):
    fill, border, acc = theme
    rect(x, y, w, h, 16, fill, border, 2)
    rect(x+2, y+16, 7, h-32, 3.5, acc)
    text(x+28, y+44, title, 26, 'bold', INK)
    text(x+28+tw(title, 26)+14, y+44, sub, 18, 'normal', SUB)
    n = len(icons); gap = (w-40)/n
    for i, (fn, label) in enumerate(icons):
        cx = x+20+gap*(i+0.5); fn(cx, y+112)
        text(cx, y+170, label, 17, 'bold', SUB, 'middle')
        if i < n-1: text(x+20+gap*(i+1), y+120, '＋', 24, 'bold', border, 'middle')
    for i, (k, s) in enumerate(steps):
        yy = y+214+i*40
        num(x+44, yy-7, k, C_SEND)
        text(x+68, yy, s, 19, 'normal', INK)
    text(x+28, y+h-18, foot, 15, 'normal', MUTED)

PC = ('#EEF4FF', '#9DB8F2', '#2B59C3')
IP = ('#F4F1FF', '#BBAAF0', '#5B3FC4')
LX, LW = 50, 560
device(LX, 160, LW, 330, 'PC', 'Chrome拡張機能', PC,
       [(lambda cx, cy: ic_browser(cx, cy, 72, '#2B59C3', '#E3ECFF', 'icon-chrome', 'Chrome'), 'Chrome'),
        (lambda cx, cy: ic_puzzle(cx, cy, 72, '#2B59C3', '#E3ECFF', 'icon-extension'), '拡張機能'),
        (lambda cx, cy: ic_chat(cx, cy, 72, '#1A73E8', '#E3ECFF', 'icon-gemini'), 'Gemini（Web）')],
       [(1, '送信を検知（質問を送った瞬間）'), (2, 'プロンプトごとに推定Whを計算')],
       'gemini.google.com の画面上で動く。推定は端末内で計算')
device(LX, 530, LW, 330, 'スマホ', 'iPhone Safari＋Userscripts', IP,
       [(lambda cx, cy: ic_browser(cx, cy, 72, '#5B3FC4', '#EDE8FF', 'icon-safari', 'Safari'), 'Safari'),
        (lambda cx, cy: ic_code(cx, cy, 72, '#5B3FC4', '#EDE8FF', 'icon-userscripts'), 'Userscripts'),
        (lambda cx, cy: ic_chat(cx, cy, 72, '#1A73E8', '#EDE8FF', 'icon-gemini-sp'), 'Gemini（Web）')],
       [(1, '送信を検知（質問を送った瞬間）'), (2, 'プロンプトごとに推定Whを計算')],
       'Userscriptsで同じスクリプトを注入し、PCと同じ処理')

# ---------- GASサーバー ----------
GX, GY, GW, GH = 790, 200, 340, 620
rect(GX, GY, GW, GH, 16, '#ECF8F1', '#86C9A2', 2)
rect(GX+16, GY+2, GW-32, 7, 3.5, '#1E7A4A')
ic_server(GX+GW/2, GY+78, 84, '#1E7A4A', '#D6F0E1', 'icon-gas')
text(GX+GW/2, GY+158, 'GASサーバー', 28, 'bold', INK, 'middle')
text(GX+GW/2, GY+186, 'Google Apps Script', 17, 'normal', SUB, 'middle')
items = [(4, '同じアカウントで合算', 'PC分とスマホ分を1人分に'),
         (None, '日別の推定Whを保存', '回数・推定Whの日合計'),
         (None, '省エネ改善率を計算', '自分の基準期間と比べた削減率')]
for i, (k, a, b) in enumerate(items):
    yy = GY+238+i*74
    if k: num(GX+36, yy-7, k, '#1E7A4A')
    else: circle(GX+36, yy-7, 6, '#1E7A4A')
    text(GX+60, yy, a, 20, 'bold', INK)
    text(GX+60, yy+26, b, 16, 'normal', SUB)
# プライバシー
PY = GY+GH-150
rect(GX+18, PY, GW-36, 132, 12, '#FFFFFF', '#1E7A4A', 2)
group('privacy'); shield(GX+60, PY+50, 46, '#1E7A4A'); end()
text(GX+94, PY+44, '本文は保存・送信しない', 20, 'bold', '#14532D')
text(GX+94, PY+72, '送るのは文字数と推定Whだけ', 17, 'normal', INK)
text(GX+36, PY+112, '質問・回答の文章はサーバーに届かない', 15, 'normal', MUTED)

# ---------- 反映（右） ----------
RX, RY, RW, RH = 1310, 160, 560, 700
rect(RX, RY, RW, RH, 16, '#F8FAFC', '#CBD5E1', 2)
rect(RX+2, RY+16, 7, RH-32, 3.5, '#334155')
num(RX+44, RY+37, 5, C_BACK, 16)
text(RX+70, RY+44, 'PC・スマホの両方に反映', 26, 'bold', INK)
# PC画面モック
mx, my, mw, mh = RX+30, RY+70, RW-60, 360
rect(mx, my, mw, mh, 10, '#FFFFFF', '#94A3B8', 2)
rect(mx, my, mw, 34, 10, '#E2E8F0'); rect(mx, my+24, mw, 10, 0, '#E2E8F0')
for i, c in enumerate(['#F87171', '#FBBF24', '#34D399']): circle(mx+20+i*18, my+17, 5, c)
rect(mx+80, my+7, 230, 20, 10, '#FFFFFF')
text(mx+92, my+22, 'gemini.google.com', 14, 'normal', MUTED)
badge(mx+mw-14, my+46, 17)
text(mx+mw-14, my+94, '↑ 右上のバッジ（今日の推定Wh・回数）', 14, 'normal', MUTED, 'end')
# ランキングパネル
px, py, pw, ph = mx+18, my+110, mw-36, 236
rect(px, py, pw, ph, 10, '#FFFFFF', '#CBD5E1', 1.5)
num(px+24, py+28, 6, C_BACK, 14)
text(px+46, py+35, '省エネ改善率ランキング', 20, 'bold', INK)
text(px+pw-14, py+35, '表示例', 14, 'normal', MUTED, 'end')
rows = [('1位', 'Aさん', 0.22), ('2位', 'あなた', 0.18), ('3位', 'Bさん', 0.09)]
for i, (rk, nm, v) in enumerate(rows):
    yy = py+80+i*48; me = (nm == 'あなた')
    if me: rect(px+10, yy-26, pw-20, 40, 8, '#FEF9C3')
    text(px+24, yy, rk, 18, 'bold', INK)
    text(px+76, yy, nm, 18, 'bold' if me else 'normal', INK)
    bw = 210*v/0.22
    rect(px+170, yy-16, 210, 18, 9, '#E5E7EB')
    rect(px+170, yy-16, bw, 18, 9, C_BACK)
    text(px+pw-16, yy, f'−{round(v*100)}%', 18, 'bold', C_BACK, 'end')
text(px+16, py+ph-14, '自分の基準期間からの削減率で並べる（使用量の多い順ではない）', 13.5, 'normal', MUTED)
# スマホモック
sx, sy = RX+40, RY+460
rect(sx, sy, 130, 220, 20, '#FFFFFF', '#94A3B8', 2.4)
rect(sx+45, sy+8, 40, 8, 4, '#94A3B8')
rect(sx+10, sy+26, 110, 6, 3, '#E2E8F0')
bx_w = 98; rect(sx+122-bx_w, sy+40, bx_w, 22, 11, '#FACC15', '#CA8A04', 1.2)
bolt(sx+122-bx_w+6, sy+44, 14, '#1F2937'); text(sx+116, sy+56, '4.3Wh', 13, 'bold', '#1F2937', 'end')
for i in range(5): rect(sx+14, sy+80+i*24, 102 - (i % 2)*30, 10, 5, '#E5E7EB')
text(sx+160, sy+56, 'iPhoneにも同じバッジを表示', 20, 'bold', INK)
text(sx+160, sy+90, '同じアカウントなので、PCとスマホの', 17, 'normal', SUB)
text(sx+160, sy+116, '利用が合算された数値になる', 17, 'normal', SUB)
text(sx+160, sy+160, 'PCのバッジ・ランキングにも', 17, 'normal', SUB)
text(sx+160, sy+186, 'スマホでの利用が反映される', 17, 'normal', SUB)

# ---------- 矢印 ----------
for yy in (300, 680):
    arrow([(LX+LW+6, yy), (GX-6, yy)], C_SEND, 5)
    num(LX+LW+40, yy-26, 3, C_SEND, 13)
    text(LX+LW+60, yy-20, '送信', 18, 'bold', C_SEND)
    text((LX+LW+GX)/2, yy+30, '文字数・推定Whのみ', 15, 'normal', SUB, 'middle')
for yy, lab in ((380, 'PCへ'), (720, 'スマホへ')):
    arrow([(GX+GW+6, yy), (RX-6, yy)], C_BACK, 5)
    text((GX+GW+RX)/2, yy-14, '集計結果', 18, 'bold', C_BACK, 'middle')
    text((GX+GW+RX)/2, yy+28, lab, 16, 'normal', SUB, 'middle')

# ---------- 将来像（点線） ----------
FX, FY, FW, FH = 50, 902, 1080, 92
rect(FX, FY, FW, FH, 14, '#F9FAFB', C_FUT, 2, dash=(9, 7))
group('icon-future-app')
rect(FX+24, FY+16, 60, 60, 14, '#FFFFFF', C_FUT, 2, dash=(6, 5))
rect(FX+42, FY+26, 24, 40, 5, '#FFFFFF', C_FUT, 2)
end()
text(FX+104, FY+40, '将来像（構想）', 18, 'bold', C_FUT)
text(FX+104+tw('将来像（構想）', 18)+16, FY+40, '専用アプリ（WebViewラッパー）でGeminiを全画面表示', 20, 'bold', INK)
text(FX+104, FY+72, '配布には Apple Developer Program への登録が必要 → 資金の訴求材料にする', 17, 'normal', SUB)
arrow([(330, FY-4), (330, 866)], C_FUT, 2.5, dash=(7, 6), hs=12)
text(342, 888, 'スマホ部分を置き換え', 14, 'normal', C_FUT)
# 不採用案
rect(1160, FY, 710, FH, 14, '#FFFFFF', '#D1D5DB', 1.5)
text(1184, FY+40, '採用しない案', 18, 'bold', MUTED)
text(1184, FY+72, 'APIキーを使って自作チャットを作る方式（却下）', 17, 'normal', SUB)

# ---------- 凡例 ----------
ly = 1040
x = 60
for color, label, dash in [(C_SEND, '端末 → サーバー（推定値の送信）', None), (C_BACK, 'サーバー → 端末（集計結果の反映）', None), (C_FUT, '将来像（構想）', (7, 6))]:
    arrow([(x, ly-6), (x+52, ly-6)], color, 3.5 if not dash else 2.5, dash, 12)
    text(x+64, ly, label, 16, 'normal', SUB)
    x += 64 + tw(label, 16) + 44
text(W-60, ly, '※アイコンは自作の簡易図形（公式ロゴではない）。推定Whは目安の値で実測ではない', 15, 'normal', MUTED, 'end')

out_svg, out_png = sys.argv[1], sys.argv[2]
doc = (f'<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}" font-family=\'{FONT}\'>\n'
       '<title>Gemini電力メーター システム構成図</title>\n' + '\n'.join(svg) + '\n</svg>\n')
open(out_svg, 'w', encoding='utf-8').write(doc)
img.save(out_png, optimize=True)
print('ok', len(svg))
