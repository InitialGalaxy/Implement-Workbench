"""Builds the workbench into one HTML file.

  python3 build.py        -> index.html      (stand-alone copy with the presets built in)
  python3 build.py web    -> web/index.html  (GitHub Pages version: no presets; they load from your private library)
"""
import json, os, sys

web = len(sys.argv) > 1 and sys.argv[1] == 'web'
tpl = open('ui.html').read()
s = tpl
parts = [('ENGINE', 'engine.js'), ('SYMBOLS', 'symbols.js')]
for k, f in parts:
    s = s.replace('/*' + k + '*/', open(f).read(), 1)
if web:
    s = s.replace('/*EXAMPLES*/', '(function (r) { r.IW_EXAMPLES = function () { return []; }; })(this);', 1)
    import time
    s = s.replace('/*WEB*/', 'window.IW_WEB = true; window.IW_BUILD = %d;' % int(time.time()), 1)
    s = s.replace('<head>', '<head>\n<link rel="manifest" href="manifest.webmanifest">\n<link rel="icon" href="icon-192.png">\n<meta name="theme-color" content="#0b0d10">', 1)
else:
    s = s.replace('/*EXAMPLES*/', open('examples.js').read() if os.path.exists('examples.js') else '(function (r) { r.IW_EXAMPLES = function () { return []; }; })(this);', 1)
s = s.replace('/*TPL*/', json.dumps(tpl).replace('<', '\\u003c'), 1)
out = 'web/index.html' if web else 'index.html'
os.makedirs(os.path.dirname(out) or '.', exist_ok=True)
open(out, 'w').write(s)
print(out, len(s))
