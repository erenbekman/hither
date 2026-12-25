const HUES = { carol: 262, eren: 24, heidi: 210, dave: 140, frank: 330, erin: 190, claude: 18 }

const avatar = (who) => ({ who })
const tile = (glyph, tone) => ({ glyph, tone })

const INVESTIGATE = 'Investigate in Claude'
const IN_CLAUDE = 'In the app, Claude Code opens in your terminal, in the folder of this repository, and shows you a plan first.'

const LANES = {
  incoming: {
    label: 'Pull Requests',
    rows: [
      { title: 'Split the billing worker into two queues', chip: ['Conflicts', 'red'], detail: 'billing #421', age: '1h', icon: avatar('eren'), unseen: true, loud: true, action: { label: 'Resolve Conflicts in Claude', title: 'Merge conflicts in acme/billing #421', text: IN_CLAUDE } },
      { title: 'Add rate limit to webhook deliveries', chip: ['Review', 'orange'], detail: 'api #418 by carol', age: '2h', icon: avatar('carol'), unseen: true, loud: true },
      { title: 'Pick a queue for invoice exports', chip: ['Comment', 'blue'], detail: 'billing #420', age: '45m', icon: avatar('eren'), unseen: true, loud: false },
      { title: 'Retry failed webhooks with backoff', chip: ['Ready', 'green'], detail: 'api #415', age: '3h', icon: avatar('eren'), unseen: false, loud: true },
      { title: 'Add missing indexes to the orders table', chip: ['Agent', 'blue'], detail: 'api #430 by claude', age: '40m', icon: avatar('claude'), unseen: true, loud: true, action: { label: 'Summarize (Sends the PR to Claude)', title: 'Summary of acme/api #430', text: 'In the app, a short summary of the changes and their risks appears here.' } },
      { title: 'Fix timezone in invoice export', detail: 'billing #411 by dave', age: '1d', icon: avatar('dave'), unseen: false, loud: true },
      { title: 'Export to CSV drops the last row', chip: ['Issue', 'gray'], detail: 'billing #406 by frank', age: '3h', icon: avatar('frank'), unseen: false, loud: false },
    ],
  },
  outgoing: {
    label: 'Ship',
    rows: [
      { title: 'Bump vite to 8.3', chip: ['main is red', 'red'], detail: 'web · main · by erin', age: '6m', icon: tile('✕', 'red'), unseen: true, loud: true, action: { label: INVESTIGATE, title: 'Red main in acme/web', text: IN_CLAUDE } },
      { title: 'Release 2.14: new checkout', chip: ['Deploy failed', 'red'], detail: 'acme.app · e5d2a71 · main', age: '4m', icon: tile('↑', 'red'), unseen: true, loud: true, action: { label: INVESTIGATE, title: 'Failed deploy of acme.app', text: `${IN_CLAUDE} The deploy log comes along.` } },
      { title: "TypeError: Cannot read properties of undefined (reading 'price')", chip: ['New error', 'orange'], detail: 'shop-api · SHOP-81 · 37 in the last hour', age: '12m', icon: tile('!', 'orange'), unseen: false, loud: true, action: { label: 'Investigate with the Deploy in Claude', title: 'Errors after the shop.acme.app deploy', text: IN_CLAUDE } },
      { title: 'Cache feature flags per request', chip: ['Checks failed', 'orange'], detail: 'api #399', age: '14m', icon: tile('✕', 'orange'), unseen: false, loud: true, action: { label: INVESTIGATE, title: 'Failing checks on acme/api #399', text: IN_CLAUDE } },
      { title: 'Retry failed card charges once', chip: ['Checks fixed', 'green'], detail: 'billing #388', age: '9m', icon: tile('✓', 'green'), unseen: false, loud: false },
      { title: 'Shop: faster product pages', chip: ['Errors after deploy', 'red'], detail: 'shop.acme.app · 4f8a6d2 · main', age: '22m', icon: tile('↑', 'green'), unseen: false, loud: false, action: { label: 'Investigate New Errors in Claude', title: 'Errors after the shop.acme.app deploy', text: IN_CLAUDE } },
    ],
  },
  agents: {
    label: 'Agents',
    rows: [
      { title: 'Claude needs your permission to use Bash', chip: ['Waiting', 'orange'], detail: 'api · Fix flaky checkout test · iTerm', age: '12m', icon: tile('✳', 'claude'), unseen: true, loud: true, waiting: ['Claude · api', 'needs your permission to use Bash'] },
      { title: 'Codex needs your permission to use shell', chip: ['Waiting', 'orange'], detail: 'Codex · billing · Ghostty', age: '2m', icon: tile('◎', 'gray'), unseen: false, loud: true, waiting: ['Codex · billing', 'needs your permission to use shell'] },
      { title: 'Working', chip: ['Working', 'gray'], detail: 'web · Migrate to Vite 8 · iTerm', age: '3m', icon: tile('✳', 'claude'), unseen: false, loud: false },
    ],
  },
}

const tabs = document.querySelector('[data-tabs]')
const needsYou = document.querySelector('[data-needs-you]')
const list = document.querySelector('[data-list]')
const tray = document.querySelector('[data-tray]')
const markSeen = document.querySelector('[data-mark-seen]')
const cards = [...document.querySelectorAll('[data-show]')]
const panel = document.querySelector('[data-panel]')
const closed = document.querySelector('[data-closed]')
const trayButton = document.querySelector('[data-tray-button]')
const refreshButton = document.querySelector('[data-refresh]')
const updated = document.querySelector('[data-updated]')
const moreButton = document.querySelector('[data-more]')
const menu = document.querySelector('[data-menu]')
const result = document.querySelector('[data-result]')
let current = 'incoming'
let agentsOn = false
let openRow

const el = (tag, className, text) => {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

const newIn = (lane) => LANES[lane].rows.filter((row) => row.unseen && row.loud).length
const shownLanes = () => Object.keys(LANES).filter((id) => id !== 'agents' || agentsOn)
const waiting = () => LANES.agents.rows.filter((row) => row.waiting)

function renderTabs() {
  tabs.replaceChildren(
    ...shownLanes().map((id) => {
      const tab = el('button', 'tab', LANES[id].label)
      tab.type = 'button'
      tab.setAttribute('role', 'tab')
      tab.setAttribute('aria-selected', String(id === current))
      const fresh = newIn(id)
      const count = el('span', `count num${fresh ? ' new' : ''}`, String(fresh || LANES[id].rows.length))
      tab.append(count)
      tab.addEventListener('click', () => show(id))
      return tab
    }),
  )
  const total = shownLanes().reduce((sum, id) => sum + newIn(id), 0)
  tray.textContent = total ? String(total) : ''
}

function renderNeedsYou() {
  const agents = waiting()
  needsYou.hidden = !agentsOn
  const heading = el('h2', 'heading', 'Needs you ')
  heading.append(el('span', 'num', String(agents.length)))
  needsYou.replaceChildren(
    heading,
    ...agents.map((row) => {
      const button = el('button', 'waiting')
      button.type = 'button'
      const text = el('span', 'text')
      text.append(el('span', 'who', row.waiting[0]), el('span', 'what', row.waiting[1]))
      button.append(el('span', 'dot'), text, el('span', 'age num', row.age))
      button.addEventListener('click', () => show('agents'))
      return button
    }),
  )
}

function iconFor(icon) {
  if (icon.who) {
    const node = el('span', 'avatar', icon.who[0].toUpperCase())
    node.style.background = `hsl(${HUES[icon.who] ?? 220} 45% 48%)`
    return node
  }
  const node = el('span', `avatar tile ${icon.tone}`, icon.glyph)
  node.setAttribute('aria-hidden', 'true')
  return node
}

function actionMenu(row) {
  const open = openRow === row
  const toggle = el('button', 'row-more', '⋯')
  toggle.type = 'button'
  toggle.setAttribute('aria-label', `Actions for ${row.title}`)
  toggle.setAttribute('aria-haspopup', 'menu')
  toggle.setAttribute('aria-expanded', String(open))
  toggle.addEventListener('click', (event) => {
    event.stopPropagation()
    setMenu(false)
    openRow = open ? undefined : row
    render()
    list.querySelector('.row-menu button')?.focus()
  })
  if (!open) return [toggle]
  const popup = el('div', 'menu row-menu')
  popup.setAttribute('role', 'menu')
  const item = el('button', '', row.action.label)
  item.type = 'button'
  item.setAttribute('role', 'menuitem')
  item.addEventListener('click', (event) => {
    event.stopPropagation()
    openRow = undefined
    showResult(row.action)
    render()
  })
  popup.append(item)
  return [toggle, popup]
}

function showResult(action) {
  result.hidden = !action
  if (!action) return
  const close = el('button', 'icon', '×')
  close.type = 'button'
  close.setAttribute('aria-label', `Close ${action.title}`)
  close.addEventListener('click', () => showResult())
  const head = el('div', 'result-head')
  head.append(el('span', 'title', action.title), close)
  result.replaceChildren(head, el('p', '', action.text))
}

function closeRowMenu() {
  if (!openRow) return
  openRow = undefined
  render()
}

function renderRows(rows) {
  return rows.map((row) => {
    const button = el('button', `row${row.unseen ? ' unseen' : ''}`)
    button.type = 'button'
    const text = el('span', 'text')
    const detail = el('span', 'detail')
    if (row.chip) detail.append(el('span', `chip ${row.chip[1]}`, row.chip[0]))
    detail.append(el('span', '', row.detail))
    text.append(el('span', 'title', row.title), detail)
    button.append(iconFor(row.icon), text, el('span', 'age num', row.age), el('span', 'dot'))
    button.addEventListener('click', () => {
      row.unseen = false
      render()
    })
    const wrap = el('div', 'wrap')
    wrap.append(button)
    if (row.action) wrap.append(...actionMenu(row))
    return wrap
  })
}

function render() {
  renderTabs()
  renderNeedsYou()
  const { rows } = LANES[current]
  list.replaceChildren(...renderRows(rows))
  markSeen.hidden = !rows.some((row) => row.unseen)
  cards.forEach((card) => card.setAttribute('aria-pressed', String(card.dataset.show === current)))
}

function show(lane) {
  if (lane === 'agents') agentsOn = true
  current = lane
  openRow = undefined
  render()
}

function setMenu(open) {
  menu.hidden = !open
  moreButton.setAttribute('aria-expanded', String(open))
}

function setPanel(open) {
  setMenu(false)
  panel.hidden = !open
  closed.hidden = open
  trayButton.classList.toggle('off', !open)
}

refreshButton.addEventListener('click', () => {
  refreshButton.classList.add('spinning')
  refreshButton.disabled = true
  setTimeout(() => {
    refreshButton.classList.remove('spinning')
    refreshButton.disabled = false
    updated.textContent = `Updated ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`
  }, 900)
})

moreButton.addEventListener('click', (event) => {
  event.stopPropagation()
  closeRowMenu()
  setMenu(menu.hidden)
})
menu.addEventListener('click', (event) => event.stopPropagation())
document.addEventListener('click', () => {
  setMenu(false)
  closeRowMenu()
})
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return
  setMenu(false)
  closeRowMenu()
})

menu.querySelector('[data-mark-all]').addEventListener('click', () => {
  Object.values(LANES).forEach((lane) => lane.rows.forEach((row) => (row.unseen = false)))
  setMenu(false)
  render()
})
menu.querySelector('[data-quit]').addEventListener('click', () => setPanel(false))
trayButton.addEventListener('click', (event) => {
  event.stopPropagation()
  setPanel(panel.hidden)
})

markSeen.addEventListener('click', () => {
  LANES[current].rows.forEach((row) => (row.unseen = false))
  render()
})

const narrow = window.matchMedia('(max-width: 900px)')
const calm = window.matchMedia('(prefers-reduced-motion: reduce)')
cards.forEach((card) =>
  card.addEventListener('click', () => {
    if (card.dataset.show === 'agents' && current === 'agents') {
      agentsOn = false
      show('incoming')
    } else show(card.dataset.show)
    setPanel(true)
    if (narrow.matches) document.querySelector('.panel').scrollIntoView({ behavior: calm.matches ? 'auto' : 'smooth', block: 'center' })
  }),
)

document.querySelectorAll('[data-copy]').forEach((button) =>
  button.addEventListener('click', async () => {
    await navigator.clipboard.writeText(button.dataset.copy)
    const note = button.querySelector('.copied')
    if (!note) return
    note.textContent = 'Copied'
    setTimeout(() => (note.textContent = ''), 1600)
  }),
)

render()
