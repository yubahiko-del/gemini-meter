"""README用GIF 4本の検査。生成スクリプトとは独立に、できあがったGIFだけを読んで確かめる。

  python3 docs/media/verify_gifs.py [出力先フォルダ]

- 各GIF: 寸法 / MB / 秒数 / GIFフレーム数 / 全フレームの遅延が40msの倍数か / 15MB以下か
- ループのつなぎ目: 最後の表示フレームと最初のフレームが一致するか
- A/B: demo-compare_note.gif と demo-compare_nonote.gif の差が注記の範囲だけか（全時刻で）
- 目視用の連続コマシート（0.4秒ごと）と、838px幅に縮めた読みやすさ確認用の画像
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageSequence

MEDIA = Path(__file__).resolve().parent
OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path.home() / "workspace/gif-redesign-20261219"
OUT.mkdir(parents=True, exist_ok=True)
FONT = ImageFont.truetype("/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc", 22)

SPECS = {  # 名前: (幅, 高さ, 目安秒数)
    "demo-compare_note.gif": (1160, 840, 30),
    "demo-compare_nonote.gif": (1160, 840, 30),
    "install-chrome.gif": (1160, 720, 20),
    "install-safari.gif": (1160, 720, 28),
}
NOTE_BOX = (600, 640, 1040, 740)    # 比較カード右下の注記まわり（A/Bの差はこの中だけのはず）


def load(name):
    im = Image.open(MEDIA / name)
    frames, delays = [], []
    for fr in ImageSequence.Iterator(im):
        delays.append(fr.info.get("duration", 0))
        frames.append(np.asarray(fr.convert("RGB")))
    return frames, delays


def at(frames, delays, t_ms):
    acc = 0
    for f, d in zip(frames, delays):
        acc += d
        if t_ms < acc:
            return f
    return frames[-1]


def sheet(frames, delays, step_ms, cols, thumb_w, path, title):
    total = sum(delays)
    ts = list(range(0, total, step_ms))
    h0, w0 = frames[0].shape[:2]
    tw, th = thumb_w, round(thumb_w * h0 / w0)
    rows = (len(ts) + cols - 1) // cols
    s = Image.new("RGB", (cols * tw, rows * (th + 28) + 40), "white")
    d = ImageDraw.Draw(s)
    d.text((8, 6), title, fill="black", font=FONT)
    for i, t in enumerate(ts):
        x, y = (i % cols) * tw, 40 + (i // cols) * (th + 28)
        s.paste(Image.fromarray(at(frames, delays, t)).resize((tw, th), Image.LANCZOS), (x, y + 26))
        d.text((x + 4, y + 1), f"{t / 1000:.1f}s", fill="black", font=FONT)
    s.save(path)
    return len(ts)


def main():
    ok = True
    data = {}
    print(f"{'file':26s} {'size':>9s} {'MB':>6s} {'sec':>6s} {'frames':>6s} {'%40':>4s} {'seam':>5s}")
    for name, (w, h, target) in SPECS.items():
        frames, delays = load(name)
        data[name] = (frames, delays)
        mb = (MEDIA / name).stat().st_size / 1e6
        all40 = all(d > 0 and d % 40 == 0 for d in delays)
        seam = int(np.abs(frames[-1].astype(int) - frames[0].astype(int)).max())
        size_ok = frames[0].shape[1] == w and frames[0].shape[0] == h
        print(f"{name:26s} {frames[0].shape[1]}x{frames[0].shape[0]} {mb:6.2f} {sum(delays) / 1000:6.2f} "
              f"{len(frames):6d} {'ok' if all40 else 'NG':>4s} {seam:5d}  (目安 {target}s)")
        ok &= all40 and size_ok and mb <= 15 and seam == 0

    # A/B 差分: 全時刻（40msごと）で比べ、差のある範囲を集める
    (fa, da), (fb, db) = data["demo-compare_note.gif"], data["demo-compare_nonote.gif"]
    assert sum(da) == sum(db), "A/Bで長さが違う"
    ys, xs, n_diff = [], [], 0
    for t in range(0, sum(da), 40):
        diff = np.abs(at(fa, da, t).astype(int) - at(fb, db, t).astype(int)).max(axis=2) > 0
        if diff.any():
            n_diff += 1
            yy, xx = np.nonzero(diff)
            ys += [yy.min(), yy.max()]
            xs += [xx.min(), xx.max()]
    if xs:
        bbox = (min(xs), min(ys), max(xs) + 1, max(ys) + 1)
        inside = (bbox[0] >= NOTE_BOX[0] and bbox[1] >= NOTE_BOX[1] and bbox[2] <= NOTE_BOX[2]
                  and bbox[3] <= NOTE_BOX[3])
        print(f"A/B: 差のある時刻 {n_diff}/{sum(da) // 40} コマ, 差の範囲 {bbox} -> "
              f"{'注記の範囲内' if inside else '範囲外あり NG'}")
        ok &= inside
    else:
        print("A/B: 差なし NG")
        ok = False

    # 目視用シート
    for name, out, cols in [("demo-compare_note.gif", "compare-contact.png", 8),
                            ("install-chrome.gif", "chrome-contact.png", 8),
                            ("install-safari.gif", "safari-contact.png", 8)]:
        n = sheet(*data[name], 400, cols, 290, OUT / out, f"{name}  0.4秒ごと")
        print(f"sheet {OUT / out}: {n} コマ")

    # A/B 並べ: カードが出そろった時刻を 838px と 358px で
    t = 24000
    a, b = Image.fromarray(at(fa, da, t)), Image.fromarray(at(fb, db, t))
    rows = []
    for wpx in (838, 358):
        hpx = round(840 * wpx / 1160)
        r = Image.new("RGB", (wpx * 2 + 20, hpx + 34), "white")
        ImageDraw.Draw(r).text((4, 2), f"A（注記あり） / B（注記なし）  {wpx}px幅", fill="black", font=FONT)
        r.paste(a.resize((wpx, hpx), Image.LANCZOS), (0, 34))
        r.paste(b.resize((wpx, hpx), Image.LANCZOS), (wpx + 20, 34))
        rows.append(r)
    ab = Image.new("RGB", (rows[0].width, sum(r.height for r in rows) + 10), "white")
    ab.paste(rows[0], (0, 0))
    ab.paste(rows[1], (0, rows[0].height + 10))
    ab.save(OUT / "ab-compare.png")
    print(f"sheet {OUT / 'ab-compare.png'}")

    # 838px 幅での読みやすさ（READMEの表示幅）: 各GIFの字幕・タイトル・締めの代表時刻
    picks = {"demo-compare_note.gif": [0, 4000, 9500, 19000, 23000, 27500],
             "install-chrome.gif": [0, 5000, 10000, 15000, 18500, 20500],
             "install-safari.gif": [0, 6000, 14000, 21000, 27000, 31500]}
    for name, ts in picks.items():
        fr, dl = data[name]
        h0 = fr[0].shape[0]
        hh = round(h0 * 838 / 1160)
        s = Image.new("RGB", (838 * 2, hh * 3), "white")
        for i, t in enumerate(ts):
            s.paste(Image.fromarray(at(fr, dl, t)).resize((838, hh), Image.LANCZOS), ((i % 2) * 838, (i // 2) * hh))
        p = OUT / f"readability-838-{name.split('.')[0]}.png"
        s.save(p)
        print(f"sheet {p}")
    print("ALL OK" if ok else "NG あり")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
