# 点击某个 exe 的「保存导出文件」对话框里的保存按钮：python click-save.py <exe 文件名>
import ctypes, os, sys
from ctypes import wintypes

user32 = ctypes.windll.user32
kernel32 = ctypes.windll.kernel32
exe_target = (sys.argv[1] if len(sys.argv) > 1 else "").lower()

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

def txt_of(h):
    buf = ctypes.create_unicode_buffer(256)
    user32.GetWindowTextW(h, buf, 256)
    return buf.value

EnumWindowsProc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
dlg = []

def cb(hwnd, lparam):
    pid = wintypes.DWORD()
    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    if user32.IsWindowVisible(hwnd) and os.path.basename(image_name(pid.value)).lower() == exe_target and cls_of(hwnd) == "#32770":
        dlg.append(hwnd)
    return True

user32.EnumWindows(EnumWindowsProc(cb), 0)
if not dlg:
    print("NO_DIALOG")
    sys.exit(2)

target_btn = []
def cb_child(hwnd, lparam):
    if cls_of(hwnd) == "Button":
        t = txt_of(hwnd)
        # 默认按钮（IDOK=1）或文字含「保存」
        if user32.GetDlgCtrlID(hwnd) == 1 or "保存" in t:
            target_btn.append((hwnd, t))
    return True

user32.EnumChildWindows(dlg[0], EnumWindowsProc(cb_child), 0)
if not target_btn:
    print("NO_SAVE_BUTTON")
    sys.exit(3)
hwnd, t = target_btn[0]
user32.PostMessageW(hwnd, 0x00F5, 0, 0)  # BM_CLICK
sys.stdout.reconfigure(encoding="utf-8")
print("CLICKED", t)
