#!/usr/bin/env python3
"""Draw the app icon as a PNG. Standard library only — no Pillow, no downloads.

The mark is a staff list: three people on a card, each with a shift. A few
large shapes, so it still reads at the size of a browser tab.

    python3 make-icon.py          # -> icon.png (1024x1024)
"""
import zlib, struct, math

SIZE  = 1024
BACK  = (0x0b, 0x6e, 0x49)
CARD  = (0xfc, 0xfa, 0xf5)
JADE  = (0x10, 0x96, 0x63), (0xa9, 0xdc, 0xc0)   # a person, their shift
AMBER = (0xf5, 0xb2, 0x3c), (0xf8, 0xd7, 0x98)

# Down the card: the row's middle, its colours and how long the shift is
ROWS = [
    (360, *JADE, 266),
    (512, *AMBER, 170),
    (664, *JADE, 222),
]

canvas = bytearray(SIZE * SIZE * 4)          # RGBA, transparent


def coverage(px, py, x, y, w, h, r):
    """Antialiased coverage of a rounded rect at one pixel, 0..1."""
    dx = abs(px - (x + w / 2)) - (w / 2 - r)
    dy = abs(py - (y + h / 2)) - (h / 2 - r)
    outside = math.hypot(max(dx, 0), max(dy, 0)) - r
    inside = min(max(dx, dy), 0)
    return min(max(0.5 - (outside + inside), 0.0), 1.0)


def rect(x, y, w, h, r, colour):
    """Composite a rounded rect onto the canvas."""
    for py in range(max(0, int(y) - 2), min(SIZE, int(y + h) + 2)):
        for px in range(max(0, int(x) - 2), min(SIZE, int(x + w) + 2)):
            a = coverage(px + 0.5, py + 0.5, x, y, w, h, r)
            if a <= 0:
                continue
            i = (py * SIZE + px) * 4
            for c in range(3):                        # source-over
                canvas[i + c] = round(colour[c] * a + canvas[i + c] * (1 - a))
            canvas[i + 3] = round(255 * a + canvas[i + 3] * (1 - a))


def write_png(path):
    raw = b''.join(b'\x00' + bytes(canvas[y * SIZE * 4:(y + 1) * SIZE * 4])
                   for y in range(SIZE))
    def chunk(tag, data):
        c = tag + data
        return struct.pack('>I', len(data)) + c + struct.pack('>I', zlib.crc32(c))
    png = (b'\x89PNG\r\n\x1a\n'
           + chunk(b'IHDR', struct.pack('>IIBBBBB', SIZE, SIZE, 8, 6, 0, 0, 0))
           + chunk(b'IDAT', zlib.compress(raw, 9))
           + chunk(b'IEND', b''))
    open(path, 'wb').write(png)


# --- the squircle: macOS sizes the art at 824 inside a 1024 canvas ---
rect(100, 100, 824, 824, 185, BACK)

# --- the card, and a row for each person: a dot and their shift ---
rect(242, 232, 540, 560, 76, CARD)
for y, person, shift, width in ROWS:
    rect(302, y - 50, 100, 100, 50, person)
    rect(436, y - 34, width, 68, 34, shift)

write_png('icon.png')
print('wrote icon.png')
