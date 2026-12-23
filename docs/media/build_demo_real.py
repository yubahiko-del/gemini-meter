#!/usr/bin/env python3
"""実機画面収録から紹介デモGIFを作る。

左にiPhone実機画面（ステータスバー・Safariツールバー切り落とし）、
右に説明テキスト、下にキャプション帯。1160x720。
連携アカウント名・連携コード欄・パネル重なりグリッチ区間は使わない。
"""
import subprocess, shutil, math
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent
SRC1 = Path.home() / "workspace/user/media_library/video/15/15bf8fa22e08ee98718d1953ad820467e37d3405ceac44fc726c4b75c08966f3.mp4"
SRC2 = Path.home() / "workspace/user/media_library/video/b0/b04d1158bf9ea526c60633928271a51a4c79a860b109641bd212f290de166182.mp4"
SRCS = {1: SRC1, 2: SRC2}
TMP = Path("/tmp/demo-real-frames")
W, H, STAGE, FPS = 1160, 720, 640, 12
REG = "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"
BOLD = "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc"
_fonts = {}
def F(size, bold=False):
    k = (size, bold)
    if k not in _fonts:
        _fonts[k] = ImageFont.truetype(BOLD if bold else REG, size)
    return _fonts[k]

BG = (243, 246, 244); INK = (29, 42, 32); SUB = (85, 102, 90)
GREEN = (31, 110, 70); BAND = (20, 42, 30); WHITE = (255, 255, 255)
LEAF_SOFT = (227, 241, 230)

# (src, start, end, speed, big, title, sub, caption, chip)
SCENES = [
    (1, 0.2, 2.4, 1.0, "23倍", "Neon・思考レベル「高」",
     "軽い質問の23倍。今日は約50 Wh・9回", "モードを変えると、倍率が変わる", None),
    (1, 3.4, 5.4, 2.0, "23倍 →", "思考レベルを「標準」へ",
     "同じNeonでも、考え方で消費が変わる", "思考レベルを下げると…", None),
    (1, 10.6, 12.0, 1.0, "7.6倍", "Neon・標準",
     "23倍から7.6倍へ。約3分の1に", "思考レベル「標準」で7.6倍", None),
    (1, 12.6, 14.2, 1.6, "7.6倍 →", "モデルをヘリウムへ",
     "軽いモデルを選ぶと、さらに下がる", "モデルを軽くすると…", None),
    (1, 15.8, 17.4, 1.0, "2.2倍", "ヘリウム・標準",
     "23倍から2.2倍へ。約10分の1に", "ヘリウムで2.2倍", None),
    (2, 5.0, 14.0, 3.0, "考え中", "Neon高で質問を送ると",
     "計算中は豆電球がビリビリ発光する", "Neon高で送ると、考え中が続く", None),
    (2, 16.0, 22.0, 3.0, "約4.9 Wh", "この質問の推定が増えていく",
     "考えている間も、消費は積み上がる", "この質問 約4.9 Wh…まだ増える", None),
    (2, 40.0, 53.0, 6.5, "約6.9 Wh", "回答が長くなるほど増える",
     "約4.9 Whから約6.9 Whまでカウントアップ", "約4.9 → 約6.9 Wh", None),
    (2, 54.0, 56.5, 1.25, "+6.9 Wh", "Neon高の1回は約6.9 Wh",
     "今日は約57 Wh・11回になった", "この質問 約6.9 Wh", "+約6.9 Wh"),
    (1, 40.6, 42.2, 0.9, "約0.81 Wh", "ヘリウムなら約0.81 Wh",
     "同じ質問でも、モードで約8分の1", "軽いモードなら約0.81 Wh", "+約0.81 Wh"),
    (2, 57.0, 59.4, 1.0, "約57 Wh", "今日の合計と身近な換算",
     "スマホ充電およそ4回分・電気代約1.8円", "今日の合計も、換算で見える", None),
]

def extract(idx, src, start, end, speed):
    d = TMP / f"s{idx}"
    d.mkdir(parents=True, exist_ok=True)
    vf = f"trim=start={start}:end={end},setpts=(PTS-STARTPTS)/{speed},fps={FPS}"
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(SRCS[src]),
                    "-vf", vf, str(d / "%04d.png")], check=True)
    return sorted(d.glob("*.png"))

def phone(frame_path):
    im = Image.open(frame_path).convert("RGB")
    # ステータスバー（時刻・電池・録画表示）とURLバー、Safariツールバーを切り落とす
    im = im.crop((0, 112, im.width, 1452))
    ph = 600
    pw = int(im.width * ph / im.height)
    im = im.resize((pw, ph), Image.LANCZOS)
    mask = Image.new("L", (pw, ph), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, pw, ph], radius=36, fill=255)
    return im, mask, pw, ph

def compose(frame_path, scene, t_scene):
    _, _, _, _, big, title, sub, cap, chip_label = scene
    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img)
    ph_im, mask, pw, ph = phone(frame_path)
    x, y = 64, (STAGE - ph) // 2
    d.rounded_rectangle([x - 7, y - 7, x + pw + 7, y + ph + 7], radius=42, fill=(18, 24, 20))
    img.paste(ph_im, (x, y), mask)
    rx = x + pw + 72
    d.text((rx, 118), "実機画面（iPhone Safari）", font=F(20), fill=SUB)
    d.text((rx, 168), big, font=F(88, True), fill=GREEN)
    d.text((rx, 292), title, font=F(34, True), fill=INK)
    # sub を幅に合わせて折る
    words, lines, cur = list(sub), [], ""
    for ch in words:
        if d.textlength(cur + ch, font=F(24)) > W - rx - 56 and cur:
            lines.append(cur); cur = ch
        else:
            cur += ch
    if cur: lines.append(cur)
    for i, ln in enumerate(lines):
        d.text((rx, 352 + i * 38), ln, font=F(24), fill=SUB)
    if chip_label:
        u = min(1.0, t_scene / 0.5)
        ease = 1 - (1 - u) ** 3
        cy = 470 - int(14 * ease)
        label = chip_label
        tw = d.textlength(label, font=F(30, True))
        d.rounded_rectangle([rx, cy, rx + tw + 56, cy + 58], radius=29, fill=GREEN)
        d.text((rx + 28, cy + 29), label, font=F(30, True), fill=WHITE, anchor="lm")
    # caption band
    d.rectangle([0, STAGE, W, H], fill=BAND)
    d.ellipse([36, STAGE + 30, 48, STAGE + 42], fill=(124, 203, 147))
    d.text((64, STAGE + 40), cap, font=F(27, True), fill=WHITE, anchor="lm")
    d.text((W - 36, STAGE + 40), "Gemini電力メーター", font=F(19),
           fill=(170, 200, 180), anchor="rm")
    return img

def main():
    if TMP.exists():
        shutil.rmtree(TMP)
    TMP.mkdir(parents=True)
    out = TMP / "out"; out.mkdir()
    n = 0
    for i, scene in enumerate(SCENES):
        frames = extract(i, scene[0], scene[1], scene[2], scene[3])
        for j, fp in enumerate(frames):
            img = compose(fp, scene, j / FPS)
            img.save(out / f"{n:04d}.png"); n += 1
        print(i, len(frames), "frames")
    print("total", n, "frames =", round(n / FPS, 1), "s")
    pal = TMP / "pal.png"
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-framerate", str(FPS),
                    "-i", str(out / "%04d.png"),
                    "-vf", "palettegen=max_colors=192:stats_mode=diff", str(pal)], check=True)
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-framerate", str(FPS),
                    "-i", str(out / "%04d.png"), "-i", str(pal),
                    "-lavfi", "paletteuse=dither=bayer:bayer_scale=4",
                    str(ROOT / "demo.gif")], check=True)
    print("wrote", ROOT / "demo.gif", (ROOT / "demo.gif").stat().st_size)

if __name__ == "__main__":
    main()
