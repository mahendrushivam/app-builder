"""Assembles frames/*.html into mocks.html. Run: python3 build.py"""
import pathlib, re

here = pathlib.Path(__file__).parent
fr = here / 'frames'
nav = (fr / '_nav.html').read_text()
head = (fr / '_detailhead.html').read_text()
sprite = (here / '_sprite.html').read_text()

def expand(html: str) -> str:
    html = html.replace('{{NAV:C}}', nav.replace('{{C}}', 'active').replace('{{A}}', ''))
    html = html.replace('{{NAV:A}}', nav.replace('{{A}}', 'active').replace('{{C}}', ''))
    def dh(m):
        name, status, meta, save, t1, t2, dl, act = m.group(1).split('|')
        out = head
        for k, v in dict(NAME=name, STATUS=status, META=meta, SAVE=save, T1=t1, T2=t2, T3='', DL=dl, ACT=act).items():
            out = out.replace('{{%s}}' % k, v)
        return out
    return re.sub(r'\{\{DETAILHEAD:(.*?)\}\}', dh, html, flags=re.S)

frames = sorted(p for p in fr.glob('[0-9]*.html'))
toc = ''.join(f'<li><a href="#f{p.stem[:2]}">{p.stem}</a></li>' for p in frames)
body = '\n'.join(expand(p.read_text()) for p in frames)
(here / 'mocks.html').write_text(f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>App Builder: Feed Connector design mocks</title>
<link rel="stylesheet" href="mocks.css"></head>
<body>
{sprite}
<header class="frame" id="intro" style="padding-bottom:8px">
  <div style="font-size:26px;font-weight:700">App Builder: Feed Connector design mocks</div>
  <p style="color:#b9becb;max-width:900px;line-height:1.55">Mid-fidelity mocks built on the app's existing dark-theme tokens (<code>src/styles.css</code>).
  Pink pins map to the numbered notes under each frame. All data is illustrative. See <code>../PLAN.md</code> for scope, API and milestones.</p>
  <ol style="color:#b9becb;columns:3;font-size:13px">{toc}</ol>
</header>
{body}
<script src="mocks.js"></script>
</body></html>""")
print('wrote mocks.html with', len(frames), 'frames')
