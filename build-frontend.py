#!/usr/bin/env python3
"""mock.html から見た目の資産を抽出して、アドオン用フロントを生成する。

生成物（コミット対象）:
  wired_room/app/static/index.html  … CSS + 骨格（相対URLで art.js/app.js を読む）
  wired_room/app/static/art.js      … SKINS / STR / drawShape / drawObj

drawShape はモックの (ctx, id) 形式から (ctx, kind, view, skinIdx, night)
形式へ機械的に変換する。kind は star/moon/cover/media/sensor/binary/
vacuum/lock/sleep/candy/fan。fan（扇風機）はここで新規追加する。
app.js は手書き（実データ化）なので生成対象外。
"""
import pathlib
import re

BASE = pathlib.Path(__file__).parent
MOCK = BASE / "mock.html"
STATIC = BASE / "wired_room" / "app" / "static"

FAN_BRANCH = """ if(t==='fan'){
  var fc=v.on?sk.main:GREY,fdk=v.on?sk.dark:GREYD;
  R(11,16,2,5,'#7a5f8c');E(12,22,6,1.8,'#5e476e');
  C(12,10,8,'rgba(230,238,248,.30)');
  P([[12,10],[12,3],[16,6]],fc);P([[12,10],[19,13],[14,16]],fc);P([[12,10],[5,13],[10,16]],fc);
  dither(13,12,5,4,fdk);
  c.beginPath();c.arc(12,10,8,0,7);c.strokeStyle=sk.accent;c.lineWidth=1;c.stroke();
  C(12,10,2.2,sk.light);R(10,9,1,1,OL);R(13,9,1,1,OL);R(11,11,2,1,OL);
  return;
 }
"""

EXTRA_CSS = """
:root{--hatch-widget-bg:#f6f0f4;--hatch-widget-surface:#fffafc;--hatch-widget-surface-muted:#f1e6ee;--hatch-widget-text:#3d2f45;--hatch-widget-muted:#8a7595;--hatch-widget-border:#e0cfe0;--hatch-widget-accent:#c95d8d;--hatch-widget-on-accent:#ffffff;--hatch-widget-focus:#c95d8d;--hatch-widget-shadow:rgba(74,44,96,.25)}
@media (prefers-color-scheme:dark){:root{--hatch-widget-bg:#241e33;--hatch-widget-surface:#2c2438;--hatch-widget-surface-muted:#382e48;--hatch-widget-text:#f2e9f4;--hatch-widget-muted:#b8a6c4;--hatch-widget-border:#57456e}}
body{margin:0;padding:18px 12px 40px;min-height:100vh;box-sizing:border-box;background:linear-gradient(180deg,#2e2a4e,#4a3a63 55%,#6e557e);font-family:system-ui,-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif}
.vr-wrap{max-width:980px}
.vr-btn:disabled{opacity:.45;cursor:not-allowed}
.vr-btn.small{padding:3px 9px;font-size:11px}
.vr-search{flex:1;min-width:160px;border:1.5px solid var(--hatch-widget-border);border-radius:999px;padding:6px 12px;background:var(--hatch-widget-surface);color:var(--hatch-widget-text);font-size:12px}
.vr-catalog{max-height:260px;overflow:auto;display:flex;flex-direction:column;gap:4px;margin-top:6px}
.vr-cat-row{display:flex;align-items:center;gap:8px;font-size:12px;padding:5px 8px;border:1px dashed var(--hatch-widget-border);border-radius:10px}
.vr-cat-row .grow{flex:1;min-width:0}
.vr-cat-row small{display:block;color:var(--hatch-widget-muted);font-size:10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.vr-cat-row.blocked{opacity:.5}
.vr-empty{position:absolute;left:50%;top:46%;transform:translate(-50%,-50%);z-index:3;background:rgba(255,250,248,.94);border:1.5px dashed #c98aa8;border-radius:14px;padding:10px 16px;font-size:13px;font-weight:700;color:#6b4258;text-align:center;box-shadow:0 4px 14px rgba(58,32,72,.35);max-width:80%}
.vr-row select{border:1.5px solid var(--hatch-widget-border);border-radius:999px;padding:5px 10px;background:var(--hatch-widget-surface);color:var(--hatch-widget-text);font-size:12px}
a.vr-btn{text-decoration:none;display:inline-block}
.vr-wrap{position:relative}
.vr-show-ui{display:none;position:absolute;top:10px;right:10px;z-index:20;width:40px;height:40px;border-radius:50%;border:1.5px solid rgba(255,235,245,.7);background:rgba(46,36,72,.55);color:#ffe9f4;font-size:17px;cursor:pointer;backdrop-filter:blur(3px)}
.vr-wrap.ui-hidden .vr-title,.vr-wrap.ui-hidden .vr-bar,.vr-wrap.ui-hidden #vr-panels,.vr-wrap.ui-hidden .vr-note{display:none}
.vr-wrap.ui-hidden .vr-show-ui{display:block}
.vr-wrap.ui-hidden .vr-frame{border-radius:18px;overflow:hidden}
details.vr-panel>summary{cursor:pointer;font-weight:700;font-size:13px;list-style:none}
details.vr-panel>summary::-webkit-details-marker{display:none}
details.vr-panel>summary::after{content:' ▸';color:var(--hatch-widget-muted)}
details.vr-panel[open]>summary::after{content:' ▾'}
.vr-obj canvas{transition:filter .3s ease}
.vr-obj.is-on canvas{filter:drop-shadow(0 0 7px rgba(255,214,150,.9)) saturate(1.18)}
.vr-obj.is-off canvas{filter:saturate(.22) brightness(.7) contrast(.95)}
.vr-obj.is-unavailable{opacity:.45}
.vr-obj.is-unavailable canvas{filter:grayscale(1)}
"""


def extract(pattern, text, name):
    m = re.search(pattern, text, re.S)
    if not m:
        raise SystemExit(f"extract failed: {name}")
    return m.group(0)


def main():
    mock = MOCK.read_text(encoding="utf-8")
    css = extract(r"(?<=<style>).*?(?=</style>)", mock, "css")
    skins = extract(r"var SKINS=\[.*?\n\];", mock, "SKINS")
    strings = extract(r"var STR=\{.*?\n\};", mock, "STR")
    draw = extract(r"function drawShape.*?(?=\nfunction status)", mock, "drawShape")

    # drawShape(ctx, id) -> drawShape(ctx, kind, view, skinIdx, night)
    replacements = [
        ("function drawShape(c,id){\n var p=S.placed[id],v=S.values[id],"
         "sk=SKINS[(p?p.skin:0)%SKINS.length];",
         "function drawShape(c,kind,view,skinIdx,night){\n var v=view,"
         "sk=SKINS[(skinIdx||0)%SKINS.length];"),
        (" var t=cat(id).type;", " var t=kind;"),
        ("if(id==='star'||id==='moon'){", "if(t==='star'||t==='moon'){"),
        ("if(id==='star'){", "if(t==='star'){"),
        ("var sky=S.night?'#232050':'#a8cfe4';",
         "var sky=night?'#232050':'#a8cfe4';"),
        ("if(S.night){C(17,8,2,'#f2e4bc');",
         "if(night){C(17,8,2,'#f2e4bc');"),
        ("if(id==='sleep'){", "if(t==='sleep'){"),
        ("function drawObj(canvas,id){",
         "function drawObj(canvas,kind,view,skinIdx,night){"),
        ("octx.scale(1.3,1.3);drawShape(octx,id);",
         "octx.scale(1.3,1.3);drawShape(octx,kind,view,skinIdx,night);"),
        (" var sw=v.on?sk.main:GREY;", FAN_BRANCH + " var sw=v.on?sk.main:GREY;"),
    ]
    for old, new in replacements:
        if old not in draw:
            raise SystemExit(f"drawShape transform failed: {old[:60]}")
        draw = draw.replace(old, new, 1)

    art_js = (
        "// Generated by build-frontend.py from mock.html — do not edit by hand.\n"
        "(function(){\n"
        + skins + "\n"
        + strings + "\n"
        + draw + "\n"
        + "window.WiredArt={SKINS:SKINS,STR:STR,drawObj:drawObj};\n"
        + "})();\n"
    )

    index_html = f"""<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>wired_room</title>
<style>{css}{EXTRA_CSS}</style>
</head>
<body>
<div class="vr-wrap">
<div class="vr-frame">
  <div class="vr-title"><div class="vr-dot" style="background:#e58bb1"></div><div class="vr-dot" style="background:#dcb36a"></div><div class="vr-dot" style="background:#7fbfa3"></div><span>wired_room</span></div>
  <div class="vr-bar" id="vr-bar"></div>
  <div class="vr-room" id="vr-room"></div>
  <button class="vr-show-ui" id="vr-show-ui" title="UIを表示">☰</button>
  <div id="vr-panels"></div>
  <div class="vr-note" id="vr-note"></div>
</div>
</div>
<script src="art.js"></script>
<script src="app.js"></script>
</body>
</html>
"""
    STATIC.mkdir(parents=True, exist_ok=True)
    (STATIC / "art.js").write_text(art_js, encoding="utf-8")
    (STATIC / "index.html").write_text(index_html, encoding="utf-8")
    print(f"art.js {len(art_js)} bytes, index.html {len(index_html)} bytes")


if __name__ == "__main__":
    main()
