// Renders the data-driven parts of the mocks (rows, sparklines, charts).
// Static mock data only; nothing here ships in the product.
const S = 'http://www.w3.org/2000/svg'
const icon = (id, cls = 'i') => `<svg class="${cls}"><use href="#${id}"/></svg>`
function spark(values, w = 90, h = 26, color = '#5b8cff') {
  const max = Math.max(...values, 1)
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * (w - 2) + 1},${h - 2 - (v / max) * (h - 5)}`).join(' ')
  return `<svg width="${w}" height="${h}"><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.6" stroke-linejoin="round"/></svg>`
}
const seeded = (seed) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647)

const connectors = [
  ['Shopify Orders', 'Orders & fulfilment events', 'REST API', 'ready', 3, 128, '2 hours ago', 'priya', 'a2', 'P', [2,3,4,3,5,4,6,5,7,6,8,9]],
  ['Tech News RSS', 'Top stories from partner outlets', 'RSS / Atom', 'ready', 1, 64, 'Yesterday', 'shivam', '', 'S', [5,4,5,6,4,5,6,5,6,7,5,6]],
  ['Zendesk Tickets', 'Support tickets for helpdesk analytics', 'REST API', 'draft', 4, 9, '3 days ago', 'alex', 'a3', 'A', [1,2,1,0,2,1,1,0,1,0,0,0]],
  ['Stripe Webhook', 'Payment intent events', 'Webhook', 'draft', 2, 0, '3 days ago', 'alex', 'a3', 'A', null],
  ['Inventory CSV', 'Nightly warehouse stock export', 'CSV / File', 'ready', 2, 12, '4 days ago', 'priya', 'a2', 'P', [0,1,1,2,1,0,1,2,1,1,1,1]],
  ['Product Hunt Feed', 'Daily launches for the growth team', 'RSS / Atom', 'ready', 2, 23, 'Last week', 'maria', 'a4', 'M', [1,2,2,3,2,1,2,3,2,2,1,2]],
  ['GitHub Releases', 'Release events from 14 repositories', 'Webhook', 'ready', 3, 19, 'Last week', 'shivam', '', 'S', [3,2,2,1,2,1,1,2,1,1,2,1]],
  ['Legacy ERP Bridge', 'SOAP wrapper for the finance ERP', 'Custom', 'draft', 7, 0, 'Nov 2', 'maria', 'a4', 'M', null],
]
const statusBadge = (s) => s === 'ready'
  ? '<span class="badge ready"><span class="dot"></span>Ready</span>'
  : '<span class="badge draft"><span class="dot"></span>Draft</span>'

const lr = document.getElementById('listing-rows')
if (lr) lr.innerHTML = connectors.map((c, i) => `
  <tr class="${i === 1 ? 'hover' : ''}">
    <td class="name-cell"><div class="nm">${c[0]}</div><div class="ds">${c[1]}</div></td>
    <td><span class="badge type">${c[2]}</span></td>
    <td>${statusBadge(c[3])}${c[0] === 'Stripe Webhook' ? '<div class="sub" style="margin-top:3px">Endpoint missing</div>' : ''}</td>
    <td class="c num">${c[4]}</td>
    <td><div class="row" style="gap:12px">${c[10] ? `<span class="num" style="width:28px;text-align:right;font-weight:600">${c[5]}</span>${spark(c[10], 80, 22)}` : '<span class="sub" style="width:28px;text-align:right">0</span><span class="sub">Never downloaded</span>'}</div></td>
    <td><div class="who"><div class="avatar sm ${c[8]}">${c[9]}</div><div><div style="font-size:13px">${c[6]}</div><div class="sub">by ${c[7]}</div></div></div></td>
    <td class="r"><div class="row" style="gap:2px;justify-content:flex-end"><div class="btn sm icon ghost" style="color:${i===1?'var(--text)':'var(--muted)'}">${icon('download')}</div><div class="btn sm icon ghost" style="${i===1?'background:var(--panel-alt);color:var(--text)':''}">${icon('more')}</div></div></td>
  </tr>`).join('')

const ms = document.getElementById('mini-spark')
if (ms) ms.outerHTML = spark([1,2,1,0,2,1,1,0,1,0,0,0], 110, 36)

// 30-day bar chart
const bars = document.getElementById('bars')
if (bars) {
  const rnd = seeded(7)
  const data = Array.from({ length: 30 }, (_, i) => Math.max(0, Math.round(2 + i * 0.12 + rnd() * 4 + (i % 7 === 5 || i % 7 === 6 ? -2 : 0))))
  data[23] = 9
  // scale so the 30 days sum to exactly 128 (matches the Downloads tile)
  let sum = data.reduce((a, b) => a + b, 0)
  for (let i = 0; sum !== 128; i = (i + 7) % 30) {
    if (i === 23) continue
    if (sum > 128 && data[i] > 1) { data[i]--; sum-- } else if (sum < 128 && data[i] < 8) { data[i]++; sum++ }
  }
  const W = 800, H = 230, L = 30, B = 24, T = 8, max = 10
  let s = ''
  for (let g = 0; g <= max; g += 2) {
    const y = T + (H - T - B) * (1 - g / max)
    s += `<line x1="${L}" x2="${W}" y1="${y}" y2="${y}" stroke="#2a2f3a" stroke-dasharray="${g ? '3 4' : ''}"/><text x="${L - 8}" y="${y + 4}" fill="#8b92a3" font-size="11" text-anchor="end">${g}</text>`
  }
  const bw = (W - L) / 30
  data.forEach((v, i) => {
    const h = (H - T - B) * (v / max), x = L + i * bw + 4, y = H - B - h
    s += `<rect x="${x}" y="${y}" width="${bw - 8}" height="${h}" rx="3" fill="${i === 23 ? '#8fb0ff' : '#5b8cff'}" opacity="${i === 23 ? 1 : 0.85}"/>`
    if (i % 5 === 0 || i === 29) s += `<text x="${x + (bw - 8) / 2}" y="${H - 6}" fill="#8b92a3" font-size="11" text-anchor="${i === 29 ? 'end' : 'middle'}">Nov ${i + 1}</text>`
  })
  const tx = L + 23 * bw + 4 + (bw - 8) / 2
  s += `<g transform="translate(${tx - 62}, 40)"><rect width="124" height="46" rx="7" fill="#1d212c" stroke="#363c4a"/><text x="12" y="19" fill="#8b92a3" font-size="11">Mon, Nov 24</text><text x="12" y="36" fill="#e8e9ec" font-size="13" font-weight="700">9 downloads</text></g>`
  bars.innerHTML = s
}

const bb = document.getElementById('by-build')
if (bb) {
  const rows = [['build 8', 34, true], ['build 7', 52], ['build 6', 28], ['build 5', 10], ['build 4', 4]]
  bb.innerHTML = rows.map(([b, n, cur]) => `
    <div><div class="row" style="font-size:13px;margin-bottom:5px"><span>${b}</span>${cur ? '<span class="badge accent" style="height:18px;font-size:10.5px">latest</span>' : ''}<div class="grow"></div><span class="num" style="font-weight:600">${n}</span></div>
    <div style="height:7px;background:var(--panel-alt);border-radius:4px"><div style="height:7px;width:${(n / 52) * 100}%;background:${cur ? '#5b8cff' : '#4a5266'};border-radius:4px"></div></div></div>`).join('') +
    '<div class="sub" style="margin-top:2px">73% of downloads this period were older builds.</div>'
}

// workspace area chart with previous period
const area = document.getElementById('area')
if (area) {
  const rnd = seeded(11)
  const cur = Array.from({ length: 30 }, (_, i) => 6 + i * 0.18 + rnd() * 5)
  const prev = Array.from({ length: 30 }, (_, i) => 5 + i * 0.08 + rnd() * 4)
  const W = 1160, H = 180, L = 30, B = 22, T = 6, max = 16
  const xy = (arr) => arr.map((v, i) => [L + (i / 29) * (W - L - 6), T + (H - T - B) * (1 - v / max)])
  const c = xy(cur), p = xy(prev)
  let s = ''
  for (let g = 0; g <= max; g += 4) { const y = T + (H - T - B) * (1 - g / max); s += `<line x1="${L}" x2="${W}" y1="${y}" y2="${y}" stroke="#2a2f3a" stroke-dasharray="${g ? '3 4' : ''}"/><text x="${L - 8}" y="${y + 4}" fill="#8b92a3" font-size="11" text-anchor="end">${g}</text>` }
  s += `<defs><linearGradient id="ga" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#5b8cff" stop-opacity=".35"/><stop offset="1" stop-color="#5b8cff" stop-opacity="0"/></linearGradient></defs>`
  s += `<path d="M${c.map((q) => q.join(',')).join(' L')} L${c[29][0]},${H - B} L${L},${H - B} Z" fill="url(#ga)"/>`
  s += `<polyline points="${p.map((q) => q.join(',')).join(' ')}" fill="none" stroke="#6b7386" stroke-width="1.6" stroke-dasharray="5 4"/>`
  s += `<polyline points="${c.map((q) => q.join(',')).join(' ')}" fill="none" stroke="#5b8cff" stroke-width="2.2"/>`
  for (let i = 0; i < 30; i += 5) s += `<text x="${c[i][0]}" y="${H - 4}" fill="#8b92a3" font-size="11" text-anchor="middle">Nov ${i + 1}</text>`
  area.innerHTML = s
}

const tr = document.getElementById('top-rows')
if (tr) {
  const top = [['Shopify Orders', 'REST API', 128, 14], ['Tech News RSS', 'RSS / Atom', 64, 11], ['Product Hunt Feed', 'RSS / Atom', 23, 7], ['GitHub Releases', 'Webhook', 19, 5], ['Inventory CSV', 'CSV / File', 12, 3], ['Zendesk Tickets', 'REST API', 9, 2]]
  tr.innerHTML = top.map(([n, t, d, u], i) => `<tr>
    <td class="sub num">${i + 1}</td><td style="font-weight:600">${n}</td><td><span class="badge type">${t}</span></td>
    <td><div class="row" style="gap:10px"><div style="width:150px;height:7px;background:var(--panel-alt);border-radius:4px"><div style="height:7px;width:${(d / 128) * 100}%;background:#5b8cff;border-radius:4px"></div></div><span class="num" style="font-weight:600">${d}</span></div></td>
    <td class="r num">${u}</td><td class="r">${spark(connectors.find((c) => c[0] === n)?.[10] || [1, 2, 1, 2], 70, 20)}</td></tr>`).join('')
}

const mc = document.getElementById('mobile-cards')
if (mc) mc.innerHTML = connectors.slice(0, 5).map((c) => `
  <div class="card" style="padding:13px 14px">
    <div class="row"><b style="font-size:14px">${c[0]}</b><div class="grow"></div>${icon('more')}</div>
    <div class="row" style="gap:6px;margin-top:8px">${statusBadge(c[3])}<span class="badge type">${c[2]}</span></div>
    <div class="row sub" style="margin-top:10px;gap:12px"><span class="row" style="gap:4px">${icon('download', 'i sm')}${c[5]}</span><span>${c[4]} param${c[4] === 1 ? "" : "s"}</span><div class="grow"></div><span>${c[6]}</span></div>
  </div>`).join('')

const sk = document.getElementById('skeleton')
if (sk) {
  const bar = (w, h = 10) => `<div style="height:${h}px;width:${w};border-radius:5px;background:linear-gradient(90deg,#1d212c,#262b38,#1d212c)"></div>`
  sk.innerHTML = [0, 1, 2, 3].map(() => `<div class="row" style="gap:14px">${bar('34%')}${bar('16%')}${bar('12%')}<div class="grow"></div>${bar('40px')}</div>`).join('')
}
