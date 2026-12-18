"""Refresh Ridgeline's local elevation grids with Python 3 and Pillow.

Source is the public-domain USGS 3DEP bare-earth DEM, in metres.
https://www.usgs.gov/3d-elevation-program/about-3dep-products-services
The grids cover the ski areas and surrounding terrain, not trail boundaries.
Review and audition changes before accepting a new survey into saved patches.
"""

import io
import json
import math
import subprocess
from pathlib import Path
from urllib.parse import urlencode

from PIL import Image

AUDIO = Path(__file__).resolve().parents[1] / "packages/web/src/lib/audio"
URL = "https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage"
WIDTH, HEIGHT = 257, 64  # One extra east endpoint for closing the cycle.


def sample(lat, lon, km):
    # Approximate square in geographic coordinates. The service returns
    # pixels west to east, starting with the northernmost scanline.
    dy = km / (2 * 111.2)
    dx = dy / math.cos(math.radians(lat))
    bbox = ",".join(f"{x:.7f}" for x in (lon - dx, lat - dy, lon + dx, lat + dy))
    query = urlencode(dict(bbox=bbox, bboxSR=4326, imageSR=4326, size=f"{WIDTH},{HEIGHT}",
                           format="tiff", pixelType="F32", adjustAspectRatio="false",
                           interpolation="RSP_BilinearInterpolation", f="image"), safe=",")
    raw = subprocess.check_output(["curl", "-fsSL", "--retry", "3", "--max-time", "60",
                                   f"{URL}?{query}"])
    image = Image.open(io.BytesIO(raw))
    if image.mode != "F" or image.size != (WIDTH, HEIGHT):
        raise ValueError(f"unexpected DEM format {image.mode} {image.size}")
    # Decimetres preserve the detail of the smaller hills. Reject NoData.
    values = [round(z * 10) for z in image.getdata()]
    if not 0 < min(values) < max(values) < 20000:
        raise ValueError("invalid elevation range")
    return [values[i:i + WIDTH] for i in range(0, len(values), WIDTH)]


if __name__ == "__main__":
    grids = []
    for area in json.loads((AUDIO / "ridgeline-areas.json").read_text()):
        rows = sample(area["lat"], area["lon"], area["km"])
        print(area["id"], min(map(min, rows)) / 10, max(map(max, rows)) / 10, flush=True)
        lines = [json.dumps(row, separators=(",", ":")) for row in rows]
        grids.append('  "' + area["id"] + '": [\n    ' + ",\n    ".join(lines) + "\n  ]")
    (AUDIO / "ridgeline-dem.json").write_text("{\n" + ",\n".join(grids) + "\n}\n")
