"""Bundle the game into one self-contained HTML file.

GitHub Pages serves the normal multi-file version, so you don't need this to
host the game. It's handy for sharing a single file or previewing the game
somewhere that only accepts one page.

Usage (from the repo root):
    python tools/build_single.py              -> dist/no-fly-zone.html (full page)
    python tools/build_single.py --fragment   -> page body only, no <html>/<head>/<body> tags
"""
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent


def build(fragment: bool) -> str:
    html = (ROOT / "index.html").read_text(encoding="utf-8")

    def inline_css(match):
        css = (ROOT / match.group(1)).read_text(encoding="utf-8")
        return f"<style>\n{css}\n</style>"

    def inline_js(match):
        js = (ROOT / match.group(1)).read_text(encoding="utf-8")
        return f"<script>\n{js}\n</script>"

    html = re.sub(r'<link rel="(manifest|apple-touch-icon)"[^>]*>\s*', "", html)  # installable-app bits only work on the real site
    html = re.sub(r'<link rel="stylesheet" href="([^"]+)">', inline_css, html)
    html = re.sub(r'<script src="([^"]+)"></script>', inline_js, html)

    if fragment:
        for tag in ("<!doctype html>", '<html lang="en">', "</html>", "<head>", "</head>", "<body>", "</body>"):
            html = html.replace(tag, "")
        html = re.sub(r'<meta charset="utf-8">\s*', "", html)
        html = re.sub(r'<meta name="viewport"[^>]*>\s*', "", html)
    return html.strip() + "\n"


if __name__ == "__main__":
    fragment = "--fragment" in sys.argv
    out = ROOT / "dist" / ("no-fly-zone-fragment.html" if fragment else "no-fly-zone.html")
    out.parent.mkdir(exist_ok=True)
    out.write_text(build(fragment), encoding="utf-8")
    print(f"Wrote {out} ({out.stat().st_size // 1024} KB)")
