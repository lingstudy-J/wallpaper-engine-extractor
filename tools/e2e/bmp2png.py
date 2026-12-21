# 把 grab-window.py 输出的 32 位 BMP 转为 PNG：python bmp2png.py in.bmp out.png
import struct, sys, zlib

src, dst = sys.argv[1], sys.argv[2]
d = open(src, 'rb').read()
off = struct.unpack_from('<I', d, 10)[0]
w, h = struct.unpack_from('<ii', d, 18)
bpp = struct.unpack_from('<H', d, 28)[0]
assert bpp == 32, bpp
topdown = h < 0
h = abs(h)
rows = []
for y in range(h):
    sy = y if topdown else (h - 1 - y)
    row = d[off + sy * w * 4: off + (sy + 1) * w * 4]
    # BGRA -> RGBA
    out = bytearray(w * 4)
    out[0::4] = row[2::4]; out[1::4] = row[1::4]; out[2::4] = row[0::4]; out[3::4] = b'\xff' * w
    rows.append(b'\x00' + bytes(out))
raw = b''.join(rows)
def chunk(t, data):
    c = struct.pack('>I', len(data)) + t + data
    return c + struct.pack('>I', zlib.crc32(t + data) & 0xffffffff)
png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw, 6)) + chunk(b'IEND', b'')
open(dst, 'wb').write(png)
print('png', w, h, len(png))
