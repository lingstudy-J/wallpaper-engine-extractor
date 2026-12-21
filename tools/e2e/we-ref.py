# 用本机 Wallpaper Engine 渲染参考帧：python tools/e2e/we-ref.py <壁纸id> [--width 1280] [--height 720] [--wait 6] [--out out-test/ref/<id>.png]
# 原理：wallpaper64.exe -control openWallpaper -file <scene.pkg> -playInWindow <标题> -width W -height H
# 打开 WE 的「弹出窗口」播放壁纸，等待若干秒后用 PrintWindow(PW_RENDERFULLCONTENT) 抓客户区像素存 PNG，最后结束进程。
import ctypes, os, struct, subprocess, sys, time, zlib
from ctypes import wintypes

WE_DIR = r'D:\Steam\steamapps\common\wallpaper_engine'
WE_EXE = os.path.join(WE_DIR, 'wallpaper64.exe')
WORKSHOP = r'D:\Steam\steamapps\workshop\content\431960'
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

user32 = ctypes.windll.user32
gdi32 = ctypes.windll.gdi32
kernel32 = ctypes.windll.kernel32
try:
    ctypes.windll.shcore.SetProcessDpiAwareness(2)
except Exception:
    pass

sys.stdout.reconfigure(encoding='utf-8')


def write_png(path, w, h, bgra):
    rows = []
    for y in range(h):
        row = bgra[y * w * 4:(y + 1) * w * 4]
        out = bytearray(w * 4)
        out[0::4] = row[2::4]; out[1::4] = row[1::4]; out[2::4] = row[0::4]; out[3::4] = b'\xff' * w
        rows.append(b'\x00' + bytes(out))
    raw = b''.join(rows)

    def chunk(t, data):
        return struct.pack('>I', len(data)) + t + data + struct.pack('>I', zlib.crc32(t + data) & 0xffffffff)

    png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0)) + \
          chunk(b'IDAT', zlib.compress(raw, 6)) + chunk(b'IEND', b'')
    open(path, 'wb').write(png)


def image_name(pid):
    h = kernel32.OpenProcess(0x1000, False, pid)
    if not h:
        return ''
    buf = ctypes.create_unicode_buffer(1024)
    size = wintypes.DWORD(1024)
    ok = kernel32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(size))
    kernel32.CloseHandle(h)
    return buf.value if ok else ''


def find_window(cls_name):
    EnumWindowsProc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    hits = []

    def cb(hwnd, lparam):
        pid = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        if not user32.IsWindowVisible(hwnd):
            return True
        if os.path.basename(image_name(pid.value)).lower() != 'wallpaper64.exe':
            return True
        buf = ctypes.create_unicode_buffer(256)
        user32.GetClassNameW(hwnd, buf, 256)
        if buf.value == cls_name:
            hits.append((hwnd, pid.value))
        return True

    user32.EnumWindows(EnumWindowsProc(cb), 0)
    return hits[0] if hits else (None, None)


def grab_client(hwnd, out_path):
    pt = wintypes.POINT(0, 0)
    user32.ClientToScreen(hwnd, ctypes.byref(pt))
    rc = wintypes.RECT()
    user32.GetClientRect(hwnd, ctypes.byref(rc))
    cw, ch = rc.right, rc.bottom
    wr = wintypes.RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(wr))
    ww, wh = wr.right - wr.left, wr.bottom - wr.top
    ox, oy = pt.x - wr.left, pt.y - wr.top

    hdc = user32.GetWindowDC(hwnd)
    mdc = gdi32.CreateCompatibleDC(hdc)
    bmp = gdi32.CreateCompatibleBitmap(hdc, ww, wh)
    gdi32.SelectObject(mdc, bmp)
    ok = user32.PrintWindow(hwnd, mdc, 2) or user32.PrintWindow(hwnd, mdc, 0)

    class BITMAPINFOHEADER(ctypes.Structure):
        _fields_ = [("biSize", wintypes.DWORD), ("biWidth", wintypes.LONG), ("biHeight", wintypes.LONG),
                    ("biPlanes", wintypes.WORD), ("biBitCount", wintypes.WORD), ("biCompression", wintypes.DWORD),
                    ("biSizeImage", wintypes.DWORD), ("biXPelsPerMeter", wintypes.LONG), ("biYPelsPerMeter", wintypes.LONG),
                    ("biClrUsed", wintypes.DWORD), ("biClrImportant", wintypes.DWORD)]

    bi = BITMAPINFOHEADER()
    bi.biSize = ctypes.sizeof(BITMAPINFOHEADER)
    bi.biWidth = ww
    bi.biHeight = -wh
    bi.biPlanes = 1
    bi.biBitCount = 32
    bi.biCompression = 0
    buf = ctypes.create_string_buffer(ww * wh * 4)
    gdi32.GetDIBits(mdc, bmp, 0, wh, buf, ctypes.byref(bi), 0)
    raw = buf.raw
    # 裁剪客户区
    lines = []
    for y in range(ch):
        sy = oy + y
        if 0 <= sy < wh:
            lines.append(raw[sy * ww * 4 + ox * 4: sy * ww * 4 + (ox + cw) * 4])
        else:
            lines.append(b'\x00' * (cw * 4))
    gdi32.DeleteObject(bmp)
    gdi32.DeleteDC(mdc)
    user32.ReleaseDC(hwnd, hdc)
    write_png(out_path, cw, ch, b''.join(lines))
    return cw, ch, bool(ok)


def main():
    args = sys.argv[1:]
    wid = args[0]
    width, height, wait, out = 1280, 720, 6.0, None
    for i, a in enumerate(args):
        if a == '--width': width = int(args[i + 1])
        if a == '--height': height = int(args[i + 1])
        if a == '--wait': wait = float(args[i + 1])
        if a == '--out': out = args[i + 1]
    if not out:
        os.makedirs(os.path.join(ROOT, 'out-test', 'ref'), exist_ok=True)
        out = os.path.join(ROOT, 'out-test', 'ref', wid + '.png')
    os.makedirs(os.path.dirname(out), exist_ok=True)
    target = os.path.join(WORKSHOP, wid, 'scene.pkg')
    if not os.path.exists(target):
        target = os.path.join(WORKSHOP, wid)
    proc = subprocess.Popen(
        [WE_EXE, '-control', 'openWallpaper', '-file', target, '-playInWindow', 'WE Ref',
         '-width', str(width), '-height', str(height), '-x', '40', '-y', '40'],
        cwd=WE_DIR)
    try:
        hwnd = None
        for _ in range(60):
            time.sleep(0.5)
            hwnd, pid = find_window('WPEOverlappedWallpaper')
            if hwnd:
                break
        if not hwnd:
            print('NO_WINDOW')
            return 2
        time.sleep(wait)
        cw, ch, ok = grab_client(hwnd, out)
        print(f'REF {wid} {cw}x{ch} ok={ok} -> {out}')
        return 0
    finally:
        subprocess.run(['taskkill', '/PID', str(proc.pid), '/T', '/F'], capture_output=True)
        time.sleep(0.5)


if __name__ == '__main__':
    sys.exit(main())
