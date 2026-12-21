# 截取某个 exe 的对话框窗口（class #32770）为 BMP：python grab-window.py <exe 文件名> <输出.bmp> [class]
# 用 PrintWindow(PW_RENDERFULLCONTENT) 抓取窗口自身内容，不受遮挡影响。
import ctypes, os, struct, sys
from ctypes import wintypes

user32 = ctypes.windll.user32
kernel32 = ctypes.windll.kernel32
gdi32 = ctypes.windll.gdi32
try:
    ctypes.windll.shcore.SetProcessDpiAwareness(2)
except Exception:
    pass

exe_target = sys.argv[1].lower()
out_path = sys.argv[2]
cls_target = sys.argv[3] if len(sys.argv) > 3 else "#32770"

def image_name(pid):
    h = kernel32.OpenProcess(0x1000, False, pid)
    if not h:
        return ""
    buf = ctypes.create_unicode_buffer(1024)
    size = wintypes.DWORD(1024)
    ok = kernel32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(size))
    kernel32.CloseHandle(h)
    return buf.value if ok else ""

def cls_of(h):
    buf = ctypes.create_unicode_buffer(256)
    user32.GetClassNameW(h, buf, 256)
    return buf.value

EnumWindowsProc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
hits = []

def cb(hwnd, lparam):
    pid = wintypes.DWORD()
    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    if user32.IsWindowVisible(hwnd) and os.path.basename(image_name(pid.value)).lower() == exe_target and cls_of(hwnd) == cls_target:
        hits.append(hwnd)
    return True

user32.EnumWindows(EnumWindowsProc(cb), 0)
if not hits:
    print("NO_WINDOW")
    sys.exit(2)
hwnd = hits[0]
rc = wintypes.RECT()
user32.GetWindowRect(hwnd, ctypes.byref(rc))
w, h = rc.right - rc.left, rc.bottom - rc.top
if w <= 0 or h <= 0:
    print("BAD_RECT", w, h)
    sys.exit(3)

hdc = user32.GetWindowDC(hwnd)
mdc = gdi32.CreateCompatibleDC(hdc)
bmp = gdi32.CreateCompatibleBitmap(hdc, w, h)
gdi32.SelectObject(mdc, bmp)
# PW_RENDERFULLCONTENT = 2
ok = user32.PrintWindow(hwnd, mdc, 2)
if not ok:
    ok = user32.PrintWindow(hwnd, mdc, 0)

class BITMAPINFOHEADER(ctypes.Structure):
    _fields_ = [("biSize", wintypes.DWORD), ("biWidth", wintypes.LONG), ("biHeight", wintypes.LONG),
                ("biPlanes", wintypes.WORD), ("biBitCount", wintypes.WORD), ("biCompression", wintypes.DWORD),
                ("biSizeImage", wintypes.DWORD), ("biXPelsPerMeter", wintypes.LONG), ("biYPelsPerMeter", wintypes.LONG),
                ("biClrUsed", wintypes.DWORD), ("biClrImportant", wintypes.DWORD)]

bi = BITMAPINFOHEADER()
bi.biSize = ctypes.sizeof(BITMAPINFOHEADER)
bi.biWidth = w
bi.biHeight = -h  # top-down
bi.biPlanes = 1
bi.biBitCount = 32
bi.biCompression = 0
buf = ctypes.create_string_buffer(w * h * 4)
lines = gdi32.GetDIBits(mdc, bmp, 0, h, buf, ctypes.byref(bi), 0)
with open(out_path, "wb") as f:
    f.write(b"BM" + struct.pack("<IHHI", 14 + 40 + w * h * 4, 0, 0, 54))
    f.write(struct.pack("<IiiHHIIiiII", 40, w, -h, 1, 32, 0, w * h * 4, 0, 0, 0, 0))
    f.write(buf.raw)
gdi32.DeleteObject(bmp)
gdi32.DeleteDC(mdc)
user32.ReleaseDC(hwnd, hdc)
print(f"GRABBED {w}x{h} lines={lines} ok={ok} -> {out_path}")
