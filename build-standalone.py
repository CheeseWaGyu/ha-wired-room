#!/usr/bin/env python3
"""Wrap mock.html fragment into standalone index.html (localStorage state shim)."""
import pathlib

base = pathlib.Path(__file__).parent
frag = (base / "mock.html").read_text()
head = """<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>wired_room — HA仮想空間モック</title>
<style>
:root{--hatch-widget-bg:#f6f0f4;--hatch-widget-surface:#fffafc;--hatch-widget-surface-muted:#f1e6ee;--hatch-widget-text:#3d2f45;--hatch-widget-muted:#8a7595;--hatch-widget-border:#e0cfe0;--hatch-widget-accent:#c95d8d;--hatch-widget-on-accent:#ffffff;--hatch-widget-focus:#c95d8d;--hatch-widget-shadow:rgba(74,44,96,.25)}
@media (prefers-color-scheme:dark){:root{--hatch-widget-bg:#241e33;--hatch-widget-surface:#2c2438;--hatch-widget-surface-muted:#382e48;--hatch-widget-text:#f2e9f4;--hatch-widget-muted:#b8a6c4;--hatch-widget-border:#57456e}}
body{margin:0;padding:22px 14px 44px;min-height:100vh;box-sizing:border-box;background:linear-gradient(180deg,#2e2a4e,#4a3a63 55%,#6e557e);font-family:system-ui,-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif}
.vr-wrap{max-width:980px !important}
</style>
<script>
window.hatchWidget={
 getState:function(d){try{var s=localStorage.getItem('wired-room-mock');return s?JSON.parse(s):d;}catch(e){return d;}},
 setState:function(s){try{localStorage.setItem('wired-room-mock',JSON.stringify(s));}catch(e){}}
};
</script>
</head>
<body>
"""
out = head + frag + "\n</body>\n</html>\n"
(base / "index.html").write_text(out)
print(len(out), "bytes ->", base / "index.html")
