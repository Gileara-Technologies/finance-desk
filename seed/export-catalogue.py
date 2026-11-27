"""Export the catalogue and company settings from the Ideaverse vault into local seed files.

Run on the owner's PC:

    py seed/export-catalogue.py "C:/Users/<you>/Documents/Ideaverse"

Writes seed/private/catalogue.json, seed/private/settings.json and seed/private/icon.png.
seed/private/ is gitignored: these files hold company details and must not be committed.
"""

import json
import sys
from pathlib import Path

vault = Path(sys.argv[1] if len(sys.argv) > 1 else ".").resolve()
tool = vault / "Gileara" / "CTO" / "Dev" / "InvoiceTool"
sys.path.insert(0, str(tool))

from catalogue import load_catalogue  # noqa: E402

out = Path(__file__).resolve().parent / "private"
out.mkdir(exist_ok=True)

items, source = load_catalogue(vault / "Gileara" / "BusinessDevelopment" / "Packages")
(out / "catalogue.json").write_text(json.dumps({"items": items, "source": source}, indent=2, ensure_ascii=False), encoding="utf-8")

settings_path = vault / "Gileara" / "Company" / "Finance" / "Invoices" / "settings.json"
if settings_path.is_file():
    settings = json.loads(settings_path.read_text(encoding="utf-8"))
else:
    from model import DEFAULT_SETTINGS  # noqa: E402

    settings = DEFAULT_SETTINGS
(out / "settings.json").write_text(json.dumps(settings, indent=2, ensure_ascii=False), encoding="utf-8")

icon = tool / "brand" / "icon.png"
if icon.is_file():
    # D1 limits one statement to 100 KB, so the icon is stored small (it prints at 0.56 in).
    from PIL import Image
    image = Image.open(icon).convert("RGBA")
    image.thumbnail((240, 240))
    image.save(out / "icon.png", optimize=True)

print(f"catalogue items: {len(items)}; settings for {settings.get('legalName')}; icon: {icon.is_file()}")
print(f"written to {out}")
