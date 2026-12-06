# Copyright (c) 2026 Gruda-Piotr. Wszelkie prawa zastrzeżone. Licencja testowa – zob. LICENSE.
"""Generuje ikony PNG aplikacji (bez zależności) – ten sam rysunek co docs/icons/icon.svg."""

import struct
import zlib
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "docs" / "icons"
NAVY = (0x14, 0x21, 0x3D)
GOLD = (0xE2, 0xB8, 0x66)
PAPER = (0xF6, 0xF4, 0xEF)

# kształty w układzie 64×64 (jak w SVG)
RECTS = [
    (14, 22, 36, 3, GOLD),
    (17, 27, 5, 17, PAPER), (25.5, 27, 5, 17, PAPER), (33.5, 27, 5, 17, PAPER), (42, 27, 5, 17, PAPER),
    (13, 46, 38, 3.5, GOLD), (11, 51, 42, 3, GOLD),
]


def inside_round_rect(x, y, size, r):
    cx = min(max(x, r), size - r)
    cy = min(max(y, r), size - r)
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r


def color_at(x, y, maskable):
    # x, y w układzie 64×64; maskable: tło na całości, rysunek w strefie bezpiecznej (80%)
    if maskable:
        x, y = (x - 32) / 0.72 + 32, (y - 32) / 0.72 + 32
    elif not inside_round_rect(x, y, 64, 14):
        return None
    for rx, ry, w, h, c in RECTS:
        if rx <= x < rx + w and ry <= y < ry + h:
            return c
    if 12 <= y <= 21:  # trójkąt (32,12)–(50,21)–(14,21)
        half = (y - 12) / 9 * 18
        if 32 - half <= x <= 32 + half:
            return GOLD
    return NAVY


def render(px, maskable=False, ss=3):
    rows = []
    for j in range(px):
        row = bytearray([0])
        for i in range(px):
            acc = [0, 0, 0, 0]
            for sj in range(ss):
                for si in range(ss):
                    c = color_at((i + (si + .5) / ss) * 64 / px, (j + (sj + .5) / ss) * 64 / px, maskable)
                    if c:
                        acc[0] += c[0]; acc[1] += c[1]; acc[2] += c[2]; acc[3] += 255
            n = ss * ss
            a = acc[3] // n
            if a:
                cov = acc[3] / 255
                row += bytes([int(acc[0] / cov), int(acc[1] / cov), int(acc[2] / cov), a])
            else:
                row += b"\0\0\0\0"
        rows.append(bytes(row))
    raw = zlib.compress(b"".join(rows), 9)

    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)

    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", px, px, 8, 6, 0, 0, 0))
            + chunk(b"IDAT", raw) + chunk(b"IEND", b""))


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "icon-192.png").write_bytes(render(192))
    (OUT / "icon-512.png").write_bytes(render(512))
    (OUT / "icon-maskable-512.png").write_bytes(render(512, maskable=True))
    print("OK")
