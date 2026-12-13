#!/usr/bin/env python3
"""
Build assets/earth-base.jpg: the whole-globe image that sits under the map
tiles. It is made from the same imagery as the tiles (EOX Sentinel-2 cloudless
2024, zoom level 4 = 16 x 16 tiles), reprojected from Web Mercator to the
plain latitude/longitude grid a globe texture needs, so areas that are still
loading show the same colours as the tiles that replace them.

Beyond 85.05 degrees north and south (outside Web Mercator) the edge rows fade
to their average colour at the poles.

Needs Python 3 with Pillow and numpy. Run from the repository root:

    python3 tools/build-base.py            # downloads the 256 tiles
    python3 tools/build-base.py DIR        # or uses DIR/{y}/{x}.jpg already saved

then `node tools/build-data.js` to refresh assets/earth-base.js (the same
image as a data URL, for opening index.html from disk).

Imagery: Sentinel-2 cloudless 2024 by EOX IT Services GmbH (contains modified
Copernicus Sentinel data 2024), CC BY-NC-SA 4.0. The output image is a
derivative and carries the same licence.
"""
import io
import math
import os
import sys
import urllib.request

import numpy as np
from PIL import Image

URL = 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/4/{y}/{x}.jpg'
Z = 4
N = 2 ** Z          # tiles per side
T = 256             # tile size
OUT_W, OUT_H = 4096, 2048
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets', 'earth-base.jpg')


def tile(src_dir, x, y):
    if src_dir:
        return Image.open(os.path.join(src_dir, str(y), '%d.jpg' % x)).convert('RGB')
    req = urllib.request.Request(URL.format(x=x, y=y), headers={'User-Agent': 'tapthemap-build'})
    with urllib.request.urlopen(req, timeout=60) as r:
        return Image.open(io.BytesIO(r.read())).convert('RGB')


def main():
    src_dir = sys.argv[1] if len(sys.argv) > 1 else None
    size = N * T
    merc = Image.new('RGB', (size, size))
    for y in range(N):
        for x in range(N):
            merc.paste(tile(src_dir, x, y), (x * T, y * T))
        print('row %d/%d' % (y + 1, N), flush=True)

    # Columns map straight across (longitude is linear in both projections).
    merc = merc.resize((OUT_W, size), Image.LANCZOS)
    m = np.asarray(merc, dtype=np.float32)

    # Each output row's latitude -> its (fractional) row in the Mercator image.
    lat = 90 - (np.arange(OUT_H) + 0.5) * 180 / OUT_H
    lat = np.clip(lat, -85.0511, 85.0511)
    phi = np.radians(lat)
    my = (1 - np.log(np.tan(math.pi / 4 + phi / 2)) / math.pi) / 2 * size - 0.5
    my = np.clip(my, 0, size - 1)
    y0 = np.floor(my).astype(int)
    y1 = np.minimum(y0 + 1, size - 1)
    f = (my - y0)[:, None, None]
    # Rows near the equator are squeezed (several Mercator rows per output
    # row): average over the span rather than sampling, to avoid aliasing.
    out = np.empty((OUT_H, OUT_W, 3), dtype=np.float32)
    step = np.abs(np.gradient(my))
    for i in range(OUT_H):
        s = step[i]
        if s > 1.5:
            a = int(max(0, math.floor(my[i] - s / 2)))
            b = int(min(size, math.ceil(my[i] + s / 2)))
            out[i] = m[a:b].mean(axis=0)
        else:
            out[i] = m[y0[i]] * (1 - f[i]) + m[y1[i]] * f[i]

    # Polar caps: fade the repeated edge row to its average colour, so the
    # pole doesn't gather streaks.
    for i in range(OUT_H):
        a = 90 - (i + 0.5) * 180 / OUT_H
        if abs(a) > 85.0511:
            t = (abs(a) - 85.0511) / (90 - 85.0511)
            out[i] = out[i] * (1 - t) + out[i].mean(axis=0) * t

    img = Image.fromarray(np.clip(out + 0.5, 0, 255).astype(np.uint8))
    img.save(OUT, quality=86, optimize=True, progressive=True)
    print('wrote', os.path.normpath(OUT), os.path.getsize(OUT), 'bytes')


if __name__ == '__main__':
    main()
