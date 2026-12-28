"""Offline release check for the standalone artifact. No app or AWS imports."""
import base64
import hashlib
from html.parser import HTMLParser
from pathlib import Path
import re
import runpy
import sys
from zipfile import ZipFile


def require(ok, message):
    if not ok:
        raise ValueError(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


class Surface(HTMLParser):
    tags = set("""html head meta title style body aside div strong nav small a b p main
                header section h1 h2 span footer i details summary svg path g text circle""".split())
    attrs = set("""lang charset http-equiv name content aria-hidden aria-label viewbox width height
                 fill stroke stroke-width stroke-linecap stroke-linejoin d id class href tabindex
                 role stroke-dasharray font-size x y cx cy r""".split())

    def __init__(self):
        super().__init__()
        self.targets = set()
        self.links = set()
        self.meta = []

    def handle_starttag(self, tag, attrs):
        require(tag in self.tags and len(set(dict(attrs))) == len(attrs), "Unexpected tag or duplicate attribute")
        for name, value in attrs:
            require(name in self.attrs and value is not None, "Unexpected HTML attribute")
            if name == "id":
                require(value not in self.targets, "Duplicate anchor")
                self.targets.add(value)
            if name == "href":
                require(tag == "a" and re.fullmatch("#[a-z-]+", value), "Navigation must stay in this document")
                self.links.add(value[1:])
            if name in {"http-equiv", "content", "charset", "name"}:
                require(tag == "meta", "Metadata in unexpected element")
        if tag == "meta":
            self.meta.append(dict(attrs))

    def handle_comment(self, data):
        raise ValueError("Unexpected comment")


def audit(root):
    site = root / "site"
    index = site / "index.html"
    archive = root / "day-zero-public-demo.zip"
    require(not site.is_symlink() and not index.is_symlink() and not archive.is_symlink(), "Symlink in release")
    require(list(site.iterdir()) == [index], "Only index.html is permitted in the public directory")
    content = index.read_bytes()
    with ZipFile(archive) as z:
        require(z.namelist() == ["index.html"] and z.read("index.html") == content and not z.comment,
                "Unexpected ZIP member or content")
    # The package must also reproduce from the reviewed release source.
    generator = runpy.run_path(str(Path(__file__).with_name("build.py")))
    require(content == generator["render"](), "Artifact differs from the build source")
    html = content.decode("utf-8")
    surface = Surface()
    surface.feed(html)
    surface.close()
    require(surface.links <= surface.targets, "Broken navigation")
    require(len([key for key in surface.links if key.startswith("tour-")]) == 8, "Incomplete tour")
    styles = re.findall(r"<style>(.*?)</style>", html, re.S)
    require(len(styles) == 1, "Expected one inline stylesheet")
    css_hash = base64.b64encode(hashlib.sha256(styles[0].encode()).digest()).decode()
    csp = (f"default-src 'none'; style-src 'sha256-{css_hash}'; script-src 'none'; connect-src 'none'; "
           "base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'; worker-src 'none'")
    require(surface.meta == [
        {"charset": "utf-8"},
        {"http-equiv": "Content-Security-Policy", "content": csp},
        {"name": "viewport", "content": "width=device-width, initial-scale=1"},
        {"name": "referrer", "content": "no-referrer"},
        {"name": "robots", "content": "noindex,nofollow,noarchive"},
    ] and html.index(csp) < html.index("<style>"), "Unexpected metadata or stylesheet digest")
    forbidden = {
        "remote resource": r"https?:|//|data:|mailto:|tel:|url\s*\(|@import|image-set\s*\(|javascript:",
        "application surface": r"/api/|_next/|sourceMappingURL|document\.cookie|localStorage|sessionStorage|fetch\s*\(",
        "private identifiers": r"lenskart|ginesys|LK-INV|LK-IN-|VEND-LK|[a-z0-9_.+-]+@[a-z0-9.-]+|\b[0-9]{10,}\b",
        "deployment or credential marker": r"amazonaws|cognito|\.env\b|bearer\s+|token\b|aws_|dzc_|"
        r"(?:AKIA|ASIA|ABSK)[a-z0-9]{12,}|PRIVATE KEY|glpat-|eyJ[\w-]{14,}\.",
    }
    for reason, pattern in forbidden.items():
        require(not re.search(pattern, html, re.I), "Found " + reason)
    require("\\" not in styles[0] and not re.search(r"@(?!media\b)", styles[0]), "Unexpected CSS import or escape")
    require(all(t in html for t in ["Public simulation", "Synthetic data only", "Payments blocked"]), "Missing safety label")
    # Compare against legacy identifiers only during QA. They are never build inputs.
    legacy = Path(__file__).resolve().parents[1] / "frontend/src/lib/mockData.ts"
    identifiers = set(re.findall(
        r'\b(?:email|name|vendor_name|entity_name|invoice_number|vendor_tax_id|buyer_tax_id|po_number):\s*"([^"]+)"',
        legacy.read_text(encoding="utf-8")))
    require(bool(identifiers), "Legacy reference list missing")
    require(not any(item.casefold() in html.casefold() for item in identifiers), "Legacy value in release")
    print(f"PASS: one HTML file, {len(surface.links)} local fragment destinations, 8 tour steps")
    print(f"PASS: zero matches for {len(identifiers)} legacy values, no contacts, credential markers, URLs or scripts")
    print("PASS: exact CSP and stylesheet digest, no network APIs, form or upload surfaces")
    print("index.html", len(content), digest(content))
    print(archive.name, archive.stat().st_size, digest(archive.read_bytes()))


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Usage: python3 -I -B public-demo/audit.py OUTPUT_DIRECTORY")
    audit(Path(sys.argv[1]))
