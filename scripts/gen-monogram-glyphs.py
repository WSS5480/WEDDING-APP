# Dev-only: regenerate lib/monogram-glyphs.json (A-Z, & and + outlines from Cormorant Garamond 500, SIL OFL).
# Usage: pip install fonttools brotli; python3 scripts/gen-monogram-glyphs.py public/fonts/cormorant-garamond-latin-500-normal.woff2 lib/monogram-glyphs.json
import json, sys
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
f = TTFont(sys.argv[1])
gs = f.getGlyphSet(); cmap = f.getBestCmap(); upm = f['head'].unitsPerEm
hhea = f['hhea']
out = {'upm': upm, 'ascent': hhea.ascent, 'descent': hhea.descent, 'capHeight': getattr(f['OS/2'], 'sCapHeight', 0), 'glyphs': {}}
for ch in "ABCDEFGHIJKLMNOPQRSTUVWXYZ&+":
    g = cmap.get(ord(ch))
    if not g: continue
    pen = SVGPathPen(gs, ntos=lambda v: ('%.1f' % v).rstrip('0').rstrip('.'))
    # flip Y so the path is in SVG coordinates with baseline at y=0
    gs[g].draw(TransformPen(pen, (1, 0, 0, -1, 0, 0)))
    out['glyphs'][ch] = {'d': pen.getCommands(), 'w': gs[g].width}
json.dump(out, open(sys.argv[2], 'w'), separators=(',', ':'))
print(len(open(sys.argv[2]).read()), out['capHeight'], upm)
