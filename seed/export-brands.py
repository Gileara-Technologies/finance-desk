"""Shrink each unit's logo and icon from the Ideaverse vault into seed/private/brands/.

    py seed/export-brands.py "C:/Users/<you>/Documents/Ideaverse"

Then load them with `node scripts/seed.mjs --remote --brands`. Images are resized and
optimised so each fits D1's 100 KB statement limit once base64-encoded.
"""

import io
import sys
from pathlib import Path

from PIL import Image

vault = Path(sys.argv[1] if len(sys.argv) > 1 else ".").resolve()
brand = vault / "Gileara" / "Company" / "Brand"
SOURCES = {
    "afh": {"icon": vault / "Holdings/Assets/AFH/AFH_Symbol_Only.png", "logo": vault / "Holdings/Assets/AFH/AFH_Horizontal_Lockup.png"},
    "gileara": {"icon": brand / "Gileara/gileara-icon.png", "logo": brand / "Gileara/gileara-full-logo.png"},
    "gileara-technologies": {
        "icon": brand / "GilearaTechnologies/gileara-technologies-icon.png",
        "logo": brand / "GilearaTechnologies/gileara-technologies-full-logo.png",
    },
    "gileara-marketing": {
        "icon": brand / "GilearaMarketing/gileara-marketing-icon.png",
        "logo": brand / "GilearaMarketing/gileara-marketing-full-logo.png",
    },
    "fortitier": {"icon": vault / "Fortitier/Company/Brand/fortitier-logo-icon.jpg", "logo": vault / "Fortitier/Company/Brand/fortitier-logo.jpeg"},
}
LIMIT = 64_000  # bytes before base64

out = Path(__file__).resolve().parent / "private" / "brands"
out.mkdir(parents=True, exist_ok=True)

for unit, files in SOURCES.items():
    for name, path in files.items():
        if not path.is_file():
            print(f"missing {unit} {name}: {path}")
            continue
        image = Image.open(path).convert("RGBA")
        bbox = image.getbbox()
        if bbox:
            image = image.crop(bbox)  # trim transparent margins
        for size in (600, 480, 400, 320, 240):
            trial = image.copy()
            trial.thumbnail((size, size))
            buf = io.BytesIO()
            trial.save(buf, "PNG", optimize=True)
            if buf.tell() <= LIMIT:
                break
            quant = trial.quantize(colors=128, method=Image.Quantize.FASTOCTREE)
            buf = io.BytesIO()
            quant.save(buf, "PNG", optimize=True)
            if buf.tell() <= LIMIT:
                break
        (out / f"{unit}--{name}.png").write_bytes(buf.getvalue())
        print(f"{unit} {name}: {trial.size} {buf.tell() // 1024} KB")
