# 把打包好的 Windows 目录压成分发用 ZIP：python tools/make-dist-zip.py
# 产物：dist/WE静态图提取器-win-x64-v1.1.0.zip（解压后得到 WE静态图提取器-win32-x64/ 文件夹，双击其中的 exe 即可）
import os, sys, zipfile

here = os.path.dirname(os.path.abspath(__file__))
root = os.path.dirname(here)
src = os.path.join(root, "dist", "win", "WE静态图提取器-win32-x64")
out = os.path.join(root, "dist", "WE静态图提取器-win-x64-v1.1.0.zip")
if not os.path.isdir(src):
    print("缺少打包目录:", src)
    sys.exit(1)
if os.path.exists(out):
    os.remove(out)
top = os.path.basename(src)
count = 0
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as z:
    for dp, dn, fn in os.walk(src):
        for f in fn:
            p = os.path.join(dp, f)
            arc = os.path.join(top, os.path.relpath(p, src)).replace("\\", "/")
            z.write(p, arc)
            count += 1
with zipfile.ZipFile(out) as z:
    bad = z.testzip()
    names = z.namelist()
print(f"zip: {out}  entries={count}  size={os.path.getsize(out)/1048576:.1f} MB  testzip={'OK' if bad is None else bad}")
print("exe entry:", [n for n in names if n.lower().endswith(".exe")][:3])
