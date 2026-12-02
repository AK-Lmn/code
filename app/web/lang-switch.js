// Language pill (globe + code) in the sidebar footer, next to the gear, and its dropdown. Only the pill and menu; no translation.
const LANGS = [
  { code: 'en', short: 'EN', label: 'English' },
  { code: 'zh', short: '中文', label: '中文' },
]
const KEY = 'lang'
const SVG = 'http://www.w3.org/2000/svg'

function read() {
  try {
    const v = localStorage.getItem(KEY)
    if (LANGS.some((l) => l.code === v)) return v
  } catch {}
  return 'en'
}
function write(v) {
  try {
    localStorage.setItem(KEY, v)
  } catch {}
}
function icon(name) {
  const s = document.createElementNS(SVG, 'svg')
  s.setAttribute('class', 'icon')
  s.setAttribute('aria-hidden', 'true')
  const u = document.createElementNS(SVG, 'use')
  u.setAttribute('href', '#i-' + name)
  s.append(u)
  return s
}

export function mountLangSwitch(doc = document) {
  const bar = doc.querySelector('.sidebar-footer')
  if (!bar || bar.querySelector('.lang-pill')) return
  let lang = read()
  const wrap = doc.createElement('div')
  wrap.className = 'lang-switch'
  const pill = doc.createElement('button')
  pill.type = 'button'
  pill.className = 'lang-pill'
  pill.setAttribute('aria-haspopup', 'listbox')
  pill.setAttribute('aria-expanded', 'false')
  const text = doc.createElement('span')
  const menu = doc.createElement('ul')
  menu.className = 'lang-menu'
  menu.setAttribute('role', 'listbox')
  menu.hidden = true
  pill.append(icon('globe'), text)
  wrap.append(pill, menu)
  bar.insertBefore(wrap, bar.querySelector('.settings-btn'))

  const close = () => {
    menu.hidden = true
    pill.setAttribute('aria-expanded', 'false')
  }
  const render = () => {
    const cur = LANGS.find((l) => l.code === lang)
    text.textContent = cur.short
    doc.documentElement.lang = lang === 'zh' ? 'zh' : 'en'
    menu.replaceChildren(
      ...LANGS.map((l) => {
        const li = doc.createElement('li')
        li.setAttribute('role', 'option')
        li.tabIndex = 0
        li.className = 'lang-item'
        li.setAttribute('aria-selected', String(l.code === lang))
        const name = doc.createElement('span')
        name.textContent = l.label
        li.append(name)
        if (l.code === lang) li.append(icon('check'))
        const pick = () => {
          lang = l.code
          write(lang)
          render()
          close()
        }
        li.addEventListener('click', pick)
        li.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            pick()
          }
        })
        return li
      }),
    )
  }
  pill.addEventListener('click', () => {
    const open = menu.hidden
    menu.hidden = !open
    pill.setAttribute('aria-expanded', String(open))
  })
  doc.addEventListener('click', (e) => {
    if (!wrap.contains(e.target)) close()
  })
  doc.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close()
  })
  render()
}

if (typeof document !== 'undefined') mountLangSwitch()
