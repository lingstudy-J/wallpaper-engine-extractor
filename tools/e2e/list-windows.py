# 列出某个 exe（含其子进程）的可见顶层窗口：python list-windows.py <exe 文件名，如 WE静态图提取器.exe>
# 输出每行：pid | class | title
import ctypes, os, sys
from ctypes import wintypes

user32 = ctypes.windll.user32
kernel32 = ctypes.windll.kernel32
target = (sys.argv[1] if len(sys.argv) > 1 else "").lower()

def image_name(pid):
    h = kernel32.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
    if not h:
        return ""
    buf = ctypes.create_unicode_buffer(1024)
    size = wintypes.DWORD(1024)
    ok = kernel32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(size))
    kernel32.CloseHandle(h)
    return buf.value if ok else ""

def text(h, fn):
    buf = ctypes.create_unicode_buffer(512)
    fn(h, buf, 512)
    return buf.value

EnumWindowsProc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
found = []

def cb(hwnd, lparam):
    pid = wintypes.DWORD()
    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    if not user32.IsWindowVisible(hwnd):
        return True
    exe = os.path.basename(image_name(pid.value)).lower()
    if target and exe != target:
        return True
    cls = text(hwnd, user32.GetClassNameW)
    title = text(hwnd, user32.GetWindowTextW)
    if title:
        found.append(f"{pid.value} | {cls} | {title}")
    return True

user32.EnumWindows(EnumWindowsProc(cb), 0)
sys.stdout.reconfigure(encoding="utf-8")
print("\n".join(found))
