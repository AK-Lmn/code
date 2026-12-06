// @ts-nocheck
// The agent UI built from real @astryxdesign/core components: AppShell + SideNav (shell-side-nav template),
// ChatLayout/ChatMessage/ChatComposer (ai-chat and ai-chat-landing templates) and a resizable preview panel.
import { useEffect, useMemo, useRef, useState } from 'react'
import { AppShell } from '@astryxdesign/core/AppShell'
import { Avatar } from '@astryxdesign/core/Avatar'
import { Badge } from '@astryxdesign/core/Badge'
import { Button } from '@astryxdesign/core/Button'
import { Card } from '@astryxdesign/core/Card'
import { ChatComposer, ChatLayout, ChatMessage, ChatMessageBubble, ChatMessageList, ChatSystemMessage, ChatToolCalls } from '@astryxdesign/core/Chat'
import { ClickableCard } from '@astryxdesign/core/ClickableCard'
import { Dialog, DialogHeader } from '@astryxdesign/core/Dialog'
import { Divider } from '@astryxdesign/core/Divider'
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu'
import { Icon } from '@astryxdesign/core/Icon'
import { Layout, LayoutContent } from '@astryxdesign/core/Layout'
import { Markdown } from '@astryxdesign/core/Markdown'
import { MoreMenu } from '@astryxdesign/core/MoreMenu'
import { NavIcon } from '@astryxdesign/core/NavIcon'
import { ProgressBar } from '@astryxdesign/core/ProgressBar'
import { Popover } from '@astryxdesign/core/Popover'
import { Tooltip } from '@astryxdesign/core/Tooltip'
import { LOGOS } from './logos'
import { TreeList } from '@astryxdesign/core/TreeList'
import { Item } from '@astryxdesign/core/Item'
import { Kbd } from '@astryxdesign/core/Kbd'
import { MetadataList, MetadataListItem } from '@astryxdesign/core/MetadataList'
import { CodeBlock } from '@astryxdesign/core/CodeBlock'
import { EmptyState } from '@astryxdesign/core/EmptyState'
import { TextInput } from '@astryxdesign/core/TextInput'
import { ResizeHandle, useResizable } from '@astryxdesign/core/Resizable'
import { Section } from '@astryxdesign/core/Section'
import { SideNav, SideNavHeading, SideNavItem, SideNavSection } from '@astryxdesign/core/SideNav'
import { HStack, StackItem, VStack } from '@astryxdesign/core/Stack'
import { Spinner } from '@astryxdesign/core/Spinner'
import { StatusDot } from '@astryxdesign/core/StatusDot'
import { Tab, TabList } from '@astryxdesign/core/TabList'
import { Text, Heading } from '@astryxdesign/core/Text'
import { TextArea } from '@astryxdesign/core/TextArea'
import { Toolbar } from '@astryxdesign/core/Toolbar'
import { useToast } from '@astryxdesign/core/Toast'
import { useClipboard } from '@astryxdesign/core/hooks'
import { useImperativeAlertDialog } from '@astryxdesign/core/AlertDialog'
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ArchiveBoxIcon,
  Bars3Icon,
  HandRaisedIcon,
  BoltIcon,
  EllipsisHorizontalIcon,
  ViewColumnsIcon,
  CommandLineIcon,
  FolderIcon,
  ListBulletIcon,
  CheckCircleIcon,
  CpuChipIcon,
  PencilIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  MicrophoneIcon,
  PaperClipIcon,
  BoltIcon,
  ArrowPathIcon,
  PuzzlePieceIcon,
  PencilIcon,
  CalendarIcon,
  ScissorsIcon,
  CheckIcon,
  ViewColumnsIcon as PanelIcon,
  Squares2X2Icon,
  ChevronLeftIcon,
  CodeBracketSquareIcon,
  ArrowPathIcon,
  CommandLineIcon as TermIcon,
  Cog8ToothIcon,
  SparklesIcon as WandIcon,
  ViewfinderCircleIcon,
  PlusIcon as Plus2,
  PlusIcon as PlusIcon2,
  AtSymbolIcon,
  BookOpenIcon,
  ClipboardDocumentIcon,
  TrashIcon,
  FolderOpenIcon,
  MagnifyingGlassIcon,
  ArrowsPointingOutIcon,
  GlobeAltIcon,
  ChatBubbleLeftEllipsisIcon,
  RectangleStackIcon,
  XMarkIcon,
  ComputerDesktopIcon,
  PlusCircleIcon,
  Cog6ToothIcon,
  DocumentTextIcon,
  FolderPlusIcon,
  PaperClipIcon,
  PlusCircleIcon,
  PlusIcon,
  MicrophoneIcon,
  ShareIcon,
  BugAntIcon,
  LinkIcon,
  SparklesIcon,
  UserCircleIcon,
  XMarkIcon,
  ArrowUturnLeftIcon,
  CodeBracketIcon,
} from '@heroicons/react/24/outline'
import { useAgent, DEMO } from './agent'
import { createKeyScreen } from '../web/key-screen.js'
import { call } from '../web/api.js'
import { mergeDraft } from '../web/task-start.js'
import { toolLineView } from '../web/model.js'
import { Selector } from '@astryxdesign/core/Selector'
import { Switch } from '@astryxdesign/core/Switch'
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import { ServerStackIcon } from '@heroicons/react/24/outline'

const DOT = { idle: 'neutral', running: 'accent', done: 'success', stopped: 'warning' }
const MODES = [
  { value: 'plan', label: 'Plan' },
  { value: 'ask', label: 'Ask before changes' },
]
const EFFORTS = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'xhigh', label: 'Extra High' },
  { value: 'max', label: 'Max' },
]
const SUGGESTIONS = [
  { heading: 'Explain this codebase', prompt: 'Explain the structure of this project' },
  { heading: 'Fix a bug', prompt: 'Find and fix the bug in' },
  { heading: 'Add a feature', prompt: 'Add a feature that' },
  { heading: 'Write tests', prompt: 'Write tests for' },
]

function groupByProject(tasks, fallback) {
  const map = new Map()
  for (const t of tasks) {
    const key = t.project || fallback || 'Tasks'
    if (!map.has(key)) map.set(key, [])
    map.get(key).push(t)
  }
  return [...map.entries()]
}

const Spacer = () => <StackItem size="fill" />

function Delta({ added, removed }) {
  return (
    <HStack gap={1.5} vAlign="center">
      <Text type="supporting" className="fl-pos">{added}</Text>
      {removed != null && <Text type="supporting" className="fl-neg">{removed}</Text>}
    </HStack>
  )
}

function TaskItem({ task, onSelect }) {
  return (
    <SideNavItem
      className="fl-task"
      label={task.title}
      href="#"
      isSelected={task.active}
      icon={task.active ? <StatusDot variant="accent" label="Selected task" /> : <StatusDot variant="neutral" label="Task" className="fl-dot-off" />}
      onClick={(e) => {
        e.preventDefault()
        onSelect(task.id)
      }}
      endContent={<Text type="supporting" color="secondary">{task.time}</Text>}
    />
  )
}

function Rail({ agent, onNewTask, onOpenKey, handleRef }) {
  const toast = useToast()
  const groups = groupByProject(agent.tasks.map((t) => ({ ...t, project: agent.rawTasks.find((r) => String(r.id) === t.id)?.project })), agent.status.project)
  return (
    <SideNav
      handleRef={handleRef}
      collapsible
      resizable={{ defaultWidth: 203, minWidth: 170, maxWidth: 380, autoSaveId: 'flisk-rail-3' }}
      header={
        <HStack gap={1} vAlign="center" className="fl-sidehead">
          <HStack gap={2} vAlign="center" className="fl-lights">
            <StatusDot variant="error" label="Close" />
            <StatusDot variant="warning" label="Minimize" />
            <StatusDot variant="success" label="Zoom" />
          </HStack>
          <Button label="Toggle sidebar" variant="ghost" size="sm" isIconOnly icon={<Icon icon={SidebarGlyph} size="sm" />} onClick={() => handleRef?.current?.getCollapseState()?.toggle()} />
          <Button label="Back" variant="ghost" size="sm" isIconOnly isDisabled icon={<Icon icon={ArrowLeftIcon} size="sm" />} />
          <Button label="Forward" variant="ghost" size="sm" isIconOnly isDisabled icon={<Icon icon={ArrowRightIcon} size="sm" />} />
        </HStack>
      }
      footer={
        <SideNavSection title="Account" isHeaderHidden>
          <Item density="compact" startContent={<Avatar name={agent.demo ? 'Ryan Bot' : agent.status.project || 'Local project'} size="xsm" />} label={<Text type="label" weight="semibold">{agent.demo ? 'Ryan Bot' : agent.status.project || 'Local project'}</Text>} endContent={<Button label="Settings" className="fl-gear" variant="ghost" size="sm" isIconOnly icon={<Icon icon={Cog6ToothIcon} size="sm" />} onClick={onOpenKey} />} />
        </SideNavSection>
      }>
      <SideNavSection title="Menu" isHeaderHidden>
        <SideNavItem label="New Task" icon={PlusCircleIcon} href="#" endContent={<Text type="supporting" color="secondary">⌘N</Text>} onClick={(e) => { e.preventDefault(); onNewTask() }} />
        <SideNavItem label="Open Workspace" icon={FolderPlusIcon} href="#" onClick={(e) => { e.preventDefault(); toast({ body: 'Open Workspace is not available yet', uniqueID: 'ws' }) }} />
        <SideNavItem label="Skills" icon={WandIcon} href="#" onClick={(e) => { e.preventDefault(); toast({ body: 'Skills are not available yet', uniqueID: 'skills' }) }} />
      </SideNavSection>
      <SideNavSection title="Tasks" endContent={<Button label="Archive tasks" variant="ghost" size="sm" isIconOnly isDisabled icon={<Icon icon={ArchiveBoxIcon} size="sm" />} />}>
        {groups.length === 0 && <Text type="supporting" color="secondary">No tasks yet. Start one with New Task.</Text>}
        {groups.map(([name, items]) => (
          <SideNavItem key={name} label={name} icon={FolderIcon} collapsible={{ defaultIsCollapsed: false }}>
            <VStack gap={0.5}>
              {items.map((t) => (
                <TaskItem key={t.id} task={t} onSelect={agent.select} />
              ))}
            </VStack>
          </SideNavItem>
        ))}
      </SideNavSection>
    </SideNav>
  )
}

function Landing({ onPick }) {
  return (
    <VStack gap={6} vAlign="center" hAlign="center" height="100%" style={{ padding: 24 }}>
      <VStack gap={1} hAlign="center">
        <Icon icon={SparklesIcon} size="lg" color="accent" />
        <Heading level={1} type="display-2">Where should we start?</Heading>
        <Text color="secondary">Pick a task or describe what you want to build.</Text>
      </VStack>
      <HStack gap={3} wrap="wrap" hAlign="center">
        {SUGGESTIONS.map((s) => (
          <ClickableCard key={s.heading} label={s.heading} variant="muted" padding={3} onClick={() => onPick(`${s.prompt}: `)}>
            <Text type="label" weight="semibold">{s.heading}</Text>
          </ClickableCard>
        ))}
      </HStack>
    </VStack>
  )
}

// Bare file names in prose become links (bold, underlined) like the reference; code spans are left alone.
const linkFiles = (text) =>
  text.split(/(`[^`]*`)/).map((part) => (part.startsWith('`') ? part : part.replace(/\b([\w-]+\.(?:html|css|js|ts|tsx|json|md))\b/g, '[$1](#)'))).join('')

const SidebarGlyph = (props) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" {...props}>
    <rect x="4" y="4.5" width="16" height="15" rx="3" /><path d="M9.5 4.5v15M15.5 9.5 13 12l2.5 2.5" />
  </svg>
)

const BranchGlyph = (props) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" {...props}>
    <circle cx="6.5" cy="18" r="2" /><circle cx="17.5" cy="6" r="2" /><path d="M6.5 4v12M17.5 8c0 5-11 3-11 8" />
  </svg>
)

const CommitGlyph = (props) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" {...props}>
    <circle cx="12" cy="12" r="3" /><path d="M3 12h6M15 12h6" />
  </svg>
)

const BrainGlyph = (props) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" {...props}>
    <path d="M12 4.5v15M9.5 4.5A3 3 0 0 0 6.6 7.3 3.2 3.2 0 0 0 5 10.2a3 3 0 0 0 1 2.3 3.2 3.2 0 0 0 .8 4.3 3 3 0 0 0 5.2 1.7M14.5 4.5a3 3 0 0 1 2.9 2.8 3.2 3.2 0 0 1 1.6 2.9 3 3 0 0 1-1 2.3 3.2 3.2 0 0 1-.8 4.3 3 3 0 0 1-5.2 1.7" />
  </svg>
)

const extOf = (path) => (path.split('.').pop() || '').toLowerCase()

function FileMark({ path, isDir = false }) {
  if (isDir) return <Icon icon={FolderIcon} size="sm" color="secondary" />
  const ext = extOf(path)
  const variant = ext === 'html' ? 'orange' : ext === 'css' ? 'purple' : ext === 'js' ? 'yellow' : ext === 'ts' || ext === 'tsx' ? 'blue' : 'neutral'
  return <Badge variant={variant} label={ext === 'html' ? '5' : ext === 'css' ? '#' : ext.slice(0, 2)} />
}

function ToolLine({ text, fallback }) {
  const { verb, rest, files, added, removed, failed, refused } = toolLineView(text, fallback)
  return (
    <HStack gap={2} vAlign="center" wrap="wrap">
      <Icon icon={refused ? XMarkIcon : verb === 'Ran' ? TermIcon : verb === 'Explored' ? ViewfinderCircleIcon : PencilIcon} size="sm" color="secondary" />
      <Text type="label" color="secondary" weight="medium">{verb}</Text>
      {files.length > 0 ? (
        <>
          {files.map((f) => (
            <HStack key={f} gap={1} vAlign="center"><FileMark path={f} /><Text type="label">{f}</Text></HStack>
          ))}
          {added && <Delta added={added} removed={removed} />}
        </>
      ) : (
        <Text type="code" color="secondary">{rest}</Text>
      )}
      {failed && <span className="fl-failed"><Badge variant="error" label="Failed" /></span>}
    </HStack>
  )
}

// Spec item 6: model picker. Provider tabs from /api/status, a search field, the provider's model list.
// Picking saves through PUT /api/settings, the same path the Settings dialog uses.
function ModelPicker({ label, onChanged, onOpenSettings }) {
  // Tabs: one per catalog provider (Flisk, Anthropic, OpenAI, OpenRouter) plus OpenCode Go from Settings.
  // Flisk models are picked here; the others run on your own key saved on inference.flisk.si, so they open that page.
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState(null)
  const [catalog, setCatalog] = useState(null)
  const [ocModels, setOcModels] = useState(null)
  const [tab, setTab] = useState('flisk')
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    if (!open || DEMO) return
    // Open on the provider in use when its models are not in the catalog, so they are not behind another tab.
    call(keyFetch, '/api/status').then((r) => {
      if (!r?.ok) return
      setStatus(r.body)
      const inUse = r.body?.providers?.find((p) => p.id === r.body.active)
      setTab(inUse && (inUse.agent || inUse.id === 'opencode-go') ? inUse.id : 'flisk')
    })
    if (!catalog) call(keyFetch, '/api/catalog').then((r) => setCatalog(r?.ok && Array.isArray(r.body?.models) ? r.body.models : [])).catch(() => setCatalog([]))
  }, [open])
  const oc = status?.providers?.find((p) => p.id === 'opencode-go')
  // Present only when the app was started with the Claude login turned on. Its models come from the connector file.
  const own = status?.providers?.find((p) => p.agent)
  useEffect(() => {
    if (!open || tab !== 'opencode-go' || ocModels || !oc?.hasKey) return
    call(keyFetch, '/api/models?provider=opencode-go').then((r) => setOcModels(r?.ok && Array.isArray(r.body?.models) ? r.body.models : [])).catch(() => setOcModels([]))
  }, [open, tab, oc?.hasKey])
  const cat = catalog ?? []
  const groups = []
  for (const m of cat) if (!groups.find((g) => g.id === m.provider)) groups.push({ id: m.provider, name: m.providerName })
  if (!groups.length) groups.push({ id: 'flisk', name: 'Flisk' })
  groups.push({ id: 'opencode-go', name: 'OpenCode Go' })
  if (own) groups.push({ id: own.id, name: own.label })
  const active = groups.find((g) => g.id === tab) ?? groups[0]
  const q = query.trim().toLowerCase()
  const rows = active.id === own?.id
    ? own.models.map((id) => ({ id, name: id, model: id, free: true, price: '', local: own.id }))
    : active.id === 'opencode-go'
    ? (ocModels ?? []).map((id) => ({ id, name: id, model: id, free: true, price: '', local: 'opencode-go' }))
    : cat.filter((m) => m.provider === active.id).map((m) => ({ ...m, local: m.free ? 'flisk' : '' }))
  const shown = rows.filter((r) => r.name.toLowerCase().includes(q))
  const current = label || 'Model'
  const choose = async (r) => {
    if (!r.local) { setOpen(false); window.open('https://inference.flisk.si/?section=model', '_blank', 'noopener'); return }
    setError('')
    const p = status?.providers?.find((x) => x.id === r.local)
    const res = await call(keyFetch, '/api/settings', { method: 'PUT', body: JSON.stringify({ active: r.local, providers: { [r.local]: { baseUrl: p?.baseUrl ?? '', model: r.model } } }) })
    if (!res?.ok) { setError('Could not switch model. Try again.'); return }
    onChanged()
    setOpen(false)
  }
  const mark = (id) => id === 'flisk' ? <Icon icon={CpuChipIcon} size="sm" />
    : LOGOS[id]
    ? <svg viewBox={LOGOS[id].viewBox} className="fl-mk" aria-hidden="true" fill="currentColor">{LOGOS[id].d.map((d, i) => <path key={i} d={d} />)}</svg>
    : <Icon icon={CommandLineIcon} size="sm" />
  let empty = ''
  if (catalog === null && active.id !== 'opencode-go' && active.id !== own?.id) empty = 'Loading models…'
  else if (active.id === own?.id) empty = ''
  else if (active.id === 'opencode-go' && !oc?.hasKey) empty = 'Add an OpenCode key in Settings.'
  else if (active.id === 'opencode-go' && ocModels === null) empty = 'Loading models…'
  else if (!shown.length) empty = 'No models match.'
  return (
    <Popover placement="top" alignment="end" width={380} label="Choose model" isOpen={open} onOpenChange={setOpen} content={
      <div className="fl-mp">
        <div className="fl-mp-tabs" role="tablist">
          {groups.map((g) => (
            <button key={g.id} type="button" role="tab" aria-selected={g.id === active.id} aria-label={g.name} title={g.name} className={g.id === active.id ? 'fl-mp-tab is-on' : 'fl-mp-tab'} onClick={() => { setTab(g.id); setQuery('') }}>
              {mark(g.id)}{g.id === active.id && <span>{g.name}</span>}
            </button>
          ))}
          <button type="button" className="fl-mp-add" aria-label="Add a provider" title="Add a provider" onClick={() => { setOpen(false); onOpenSettings?.() }}><Icon icon={PlusIcon} size="sm" /></button>
        </div>
        <label className="fl-mp-search"><Icon icon={MagnifyingGlassIcon} size="sm" /><input placeholder="Search models" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search models" autoFocus /></label>
        <div className="fl-mp-list" role="listbox" aria-label="Models">
          {empty && <div className="fl-mp-empty">{empty}</div>}
          {shown.map((r) => (
            <button key={r.id} type="button" role="option" aria-selected={r.model === current} className="fl-mp-row" onClick={() => choose(r)}>
              <span>{r.name}</span>{r.price && r.price !== 'free' && <span className="fl-mp-meta">{r.price}</span>}{!r.local && <span className="fl-mp-meta">your key</span>}
            </button>
          ))}
        </div>
        {active.id === own?.id && <div className="fl-mp-empty">{own.note}</div>}
        {error && <div className="fl-mp-empty">{error}</div>}
      </div>
    }>
      {(trigger) => <Button label={`Model: ${current}`} variant="ghost" size="sm" className="fl-mp-btn" {...trigger}>{current}</Button>}
    </Popover>
  )
}

// Spec item 5: the composer + menu. Only Plan has a backend today; the rest show as disabled, never dead clicks.
const PLUS_GROUPS = [
  [{ label: 'Attach files', icon: PaperClipIcon }],
  [{ label: 'Skills', icon: BoltIcon }, { label: 'Plan', icon: ListBulletIcon, plan: true }, { label: 'Loop', icon: ArrowPathIcon }, { label: 'Plugin', icon: PuzzlePieceIcon }],
  [{ label: 'Save draft…', icon: PencilIcon }, { label: 'Send later…', icon: CalendarIcon }, { label: 'Insert snippet', icon: ScissorsIcon }],
]
function PlusMenu({ onPlan }) {
  const [open, setOpen] = useState(false)
  return (
    <Popover placement="top" alignment="start" width={240} label="Add" isOpen={open} onOpenChange={setOpen} content={
      <VStack gap={0} className="fl-plus-menu">
        {PLUS_GROUPS.map((g, gi) => (
          <VStack gap={0} key={gi}>
            {gi > 0 && <Divider />}
            {g.map((it) => (
              <button key={it.label} type="button" className="fl-plus-row" disabled={!it.plan} onClick={() => { if (it.plan) { onPlan(); setOpen(false) } }}>
                <Icon icon={it.icon} size="sm" /><span>{it.label}</span>
              </button>
            ))}
          </VStack>
        ))}
      </VStack>
    }>
      {(trigger) => <Button label="Add" variant="ghost" size="sm" isIconOnly className="fl-plus-btn" icon={<Icon icon={PlusIcon} size="sm" />} {...trigger} />}
    </Popover>
  )
}

// Spec item 7: effort popover, Cycle shortcut, step buttons. Option+T raises, Option+Shift+T lowers.
function EffortPicker({ value, onChange }) {
  const [open, setOpen] = useState(false)
  const i = Math.max(0, EFFORTS.findIndex((e) => e.value === value))
  const step = (d) => onChange(EFFORTS[Math.min(EFFORTS.length - 1, Math.max(0, i + d))].value)
  useEffect(() => {
    const onKey = (e) => {
      if (!e.altKey || e.metaKey || e.ctrlKey || e.code !== 'KeyT') return
      e.preventDefault()
      step(e.shiftKey ? -1 : 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  return (
    <HStack gap={1} vAlign="center" className="fl-effort">
      <Popover placement="top" alignment="start" width={220} label="Effort" isOpen={open} onOpenChange={setOpen} content={
        <VStack gap={0} className="fl-effort-menu">
          <Text color="secondary" className="fl-effort-title">Effort</Text>
          {EFFORTS.map((e) => (
            <button key={e.value} type="button" className="fl-effort-row" aria-pressed={e.value === value} onClick={() => { onChange(e.value); setOpen(false) }}>
              <span>{e.label}</span>{e.value === value && <Icon icon={CheckIcon} size="sm" />}
            </button>
          ))}
          <Divider />
          <button type="button" className="fl-effort-row" onClick={() => step(1)}>
            <span>Cycle</span><kbd className="fl-kbd">⌥ T</kbd>
          </button>
        </VStack>
      }>
        {(trigger) => <Button label={`Effort: ${EFFORTS[i].label}`} variant="ghost" size="sm" className="fl-effort-btn" {...trigger}>{EFFORTS[i].label}</Button>}
      </Popover>
      <Tooltip content="Lower effort (⌥ ⇧ T)"><Button label="Lower effort" variant="ghost" size="sm" isIconOnly className="fl-effort-step" isDisabled={i === 0} icon={<Icon icon={ChevronDownIcon} size="sm" />} onClick={() => step(-1)} /></Tooltip>
      <Tooltip content="Raise effort (⌥ T)"><Button label="Raise effort" variant="ghost" size="sm" isIconOnly className="fl-effort-step" isDisabled={i === EFFORTS.length - 1} icon={<Icon icon={ChevronUpIcon} size="sm" />} onClick={() => step(1)} /></Tooltip>
    </HStack>
  )
}

function Thread({ agent }) {
  if (!agent.activeId) return null
  const waiting = agent.approvals.find((a) => !a.expired)
  return (
    <ChatMessageList>
      {agent.rows.map((row) => {
        if (row.kind === 'group') {
          return (
            <ChatMessage key={row.key} sender="assistant">
              {row.items.map((it) => (
                <ToolLine key={it.key} fallback={row.verb} text={it.text} />
              ))}
            </ChatMessage>
          )
        }
        if (row.role === 'user') {
          return (
            <ChatMessage key={row.key} sender="user">
              <ChatMessageBubble className="fl-user-bubble">{row.text}</ChatMessageBubble>
            </ChatMessage>
          )
        }
        return (
          <ChatMessage key={row.key} sender="assistant">
            <ChatMessageBubble variant="ghost" width="100%" className="fl-assistant-text">
              <Markdown density="compact">{linkFiles(row.text)}</Markdown>
            </ChatMessageBubble>
          </ChatMessage>
        )
      })}
      {agent.changes && !agent.changes.empty && (
        <ChatMessage sender="assistant">
          <Card variant="muted" padding={0} width="100%" className="fl-changes">
            <Item
              density="compact"
              label={<HStack gap={2} vAlign="center"><Text type="label" weight="semibold">{agent.changes.title}</Text><Delta added={agent.changes.stat.split(' ')[0]} removed={agent.changes.stat.split(' ')[1]} /></HStack>}
              endContent={<Button label="Undo" variant="ghost" size="sm" className="fl-undo" endContent={<Icon icon={ArrowUturnLeftIcon} size="sm" />} onClick={() => agent.onUndo()} />}
            />
            <Divider />
            {agent.changes.files.map((f) => (
              <Item key={f.path} density="compact" startContent={<FileMark path={f.path} />} label={f.path} endContent={<Delta added={`+${f.added}`} removed={`-${f.removed}`} />} />
            ))}
          </Card>
        </ChatMessage>
      )}
      {agent.undo && <ChatSystemMessage>{agent.undo.title}{agent.undo.reason ? `: ${agent.undo.reason}` : ''}</ChatSystemMessage>}
      {waiting ? (
        <ChatSystemMessage>Waiting for you: {waiting.title} Decide on the approvals page (link in your terminal).</ChatSystemMessage>
      ) : (
        !agent.demo && agent.active?.state === 'running' && <ChatSystemMessage>Working…</ChatSystemMessage>
      )}
    </ChatMessageList>
  )
}

function Composer({ agent, value, setValue, onOpenSettings }) {
  const toast = useToast()
  const mode = MODES.find((m) => m.value === agent.mode) ?? MODES[0]
  const effort = EFFORTS.find((m) => m.value === agent.effort) ?? EFFORTS[1]
  const soon = (what) => toast({ body: `${what} is not available yet`, uniqueID: what })
  // A first turn that failed (429, offline) hands its text back so the person does not retype it.
  useEffect(() => {
    const lost = agent.activeId == null ? undefined : agent.retry[agent.activeId]
    if (lost === undefined) return
    setValue((v) => mergeDraft(v, lost))
    agent.clearRetry(agent.activeId)
  }, [agent.retry, agent.activeId])
  return (
    <ChatComposer
      value={value}
      onChange={setValue}
      onSubmit={async (text) => {
        if (agent.demo) return
        const hadTask = agent.activeId != null
        const ok = await agent.send(text)
        // The composer empties itself on submit, so nothing to clear on success. A failed follow-up comes back through
        // agent.retry; a failed create (no task yet, so no retry slot) puts the text back here.
        if (!ok && !hadTask && text.trim() !== '') setValue((v) => mergeDraft(v, text))
      }}
      placeholder={agent.activeId ? 'Ask for follow-up changes' : 'Describe a task to start'}
      status={agent.notice ? { type: 'error', message: agent.notice } : undefined}
      sendActions={
        <>
          {(agent.demo || agent.running || agent.active?.canStop) && <Spinner size="sm" label="Working" isLabelHidden />}
          {agent.active?.canStop && <Button label="Stop" variant="ghost" size="sm" onClick={agent.stop} />}
          <ModelPicker label={agent.modelLabel} onChanged={agent.refreshStatus} onOpenSettings={onOpenSettings} />
          <EffortPicker value={effort.value} onChange={agent.setEffort} />
          <Tooltip content="Voice input coming soon"><span className="fl-mic-wrap"><Button label="Voice input" variant="ghost" size="sm" isIconOnly isDisabled className="fl-mic" icon={<Icon icon={MicrophoneIcon} size="sm" />} /></span></Tooltip>
        </>
      }
      footerActions={
        <>
          <PlusMenu onPlan={() => agent.setMode('plan')} />
          <DropdownMenu
            button={{ label: mode.label, variant: 'ghost', size: 'sm', icon: <Icon icon={HandRaisedIcon} size="sm" />, children: mode.label }}
            items={MODES.map((m) => ({ label: m.label, onClick: () => agent.setMode(m.value) }))}
          />
        </>
      }
    />
  )
}

const TAB_META = {
  details: { label: 'Details', icon: ListBulletIcon },
  preview: { label: 'Document', icon: DocumentTextIcon },
  files: { label: 'Files', icon: FolderIcon },
  terminal: { label: 'Terminal', icon: TermIcon },
  browser: { label: 'Browser', icon: GlobeAltIcon },
}

function treeOf(paths, onPick, selected) {
  const root = []
  for (const full of paths) {
    const parts = full.split('/')
    let level = root
    parts.forEach((name, i) => {
      const id = parts.slice(0, i + 1).join('/')
      let node = level.find((n) => n.id === id)
      if (!node) {
        const isDir = i < parts.length - 1
        node = { id, label: name, startContent: <FileMark path={isDir ? 'x.dir' : full} isDir={isDir} /> }
        if (isDir) { node.children = []; node.isExpanded = true } else { node.onClick = () => onPick(full); node.isSelected = full === selected }
        level.push(node)
      }
      level = node.children ?? level
    })
  }
  return root
}

function Pane({ children }) {
  return (
    <Section variant="transparent" padding={3} style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
      <VStack gap={3}>{children}</VStack>
    </Section>
  )
}

function FilesView({ agent }) {
  const [filter, setFilter] = useState('')
  const [picked, setPicked] = useState('')
  const all = (agent.git?.rows ?? []).map((r) => r.path)
  const paths = all.filter((p) => p.toLowerCase().includes(filter.toLowerCase()))
  const sel = picked || all[0] || ''
  const row = (agent.git?.rows ?? []).find((r) => r.path === sel)
  const stat = agent.changes?.files.find((f) => f.path === sel)
  if (!all.length) return <EmptyState isCompact icon={<Icon icon={FolderIcon} size="md" />} title="No changed files" description="Files the agent changes in this project show up here." />
  return (
    <Pane>
      <TextInput label="Filter files" isLabelHidden size="sm" value={filter} onChange={setFilter} placeholder="Filter files" startIcon={MagnifyingGlassIcon} hasClear />
      <TreeList aria-label="Changed files" density="compact" items={treeOf(paths, setPicked, sel)} />
      {sel && (
        <VStack gap={2}>
          <Heading level={3} accessibilityLevel={2} maxLines={1}>{sel.split('/').pop()}</Heading>
          <Text type="supporting" color="secondary" maxLines={1}>{sel}</Text>
          <MetadataList>
            <MetadataListItem label="Status">{row?.statusLabel ?? 'Changed'}</MetadataListItem>
            {stat && <MetadataListItem label="Added">+{stat.added}</MetadataListItem>}
            {stat && <MetadataListItem label="Removed">−{stat.removed}</MetadataListItem>}
          </MetadataList>
        </VStack>
      )}
    </Pane>
  )
}

function TerminalView({ agent }) {
  const [tab, setTab] = useState('terminal')
  const ran = []
  for (const row of agent.rows) if (row.kind === 'group') for (const it of row.items) { const m = it.text.match(/^Ran (.*?)( Failed)?$/); if (m) ran.push({ cmd: m[1], failed: !!m[2] }) }
  const failed = ran.filter((r) => r.failed)
  const code = (tab === 'terminal' ? ran.map((r) => `$ ${r.cmd}`) : failed.map((r) => `$ ${r.cmd}\n  exited with an error`)).join('\n')
  return (
    <Pane>
      <TabList size="sm" value={tab} onChange={setTab} aria-label="Terminal sections">
        <Tab value="terminal" label="Terminal" />
        <Tab value="problems" label={`Problems${failed.length ? ` (${failed.length})` : ''}`} />
      </TabList>
      {code ? <CodeBlock code={code} language="bash" hasCopyButton size="sm" /> : <EmptyState isCompact icon={<Icon icon={TermIcon} size="md" />} title={tab === 'terminal' ? 'No commands yet' : 'No problems'} description="Commands the agent runs are listed here. This view is read-only." />}
    </Pane>
  )
}

function BrowserView() {
  const [url, setUrl] = useState('http://localhost:3000')
  return (
    <Pane>
      <TextInput label="Address" isLabelHidden size="sm" value={url} onChange={setUrl} startIcon={GlobeAltIcon} />
      <EmptyState isCompact icon={<Icon icon={GlobeAltIcon} size="md" />} title="Browser preview is not connected" description="Embedding a running app needs a dev-server proxy, which this build does not have yet." />
    </Pane>
  )
}

const DEMO_CONTEXT = { used: 219700, limit: 400000, parts: [['Messages', 149300, 'accent'], ['MCP tools', 26600, 'error'], ['System tools', 13400, 'success'], ['System prompt', 10600, 'warning'], ['Skills', 9900, 'neutral'], ['Memory files', 3600, 'neutral']] }
const fmtK = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n))

function EnvironmentPopover({ agent }) {
  const project = agent.demo ? 'gomoku-ai' : agent.status.project
  const rows = [
    { icon: ComputerDesktopIcon, label: 'This computer', end: <Badge label="Local" /> },
    { icon: FolderIcon, label: project || 'No project' },
    { icon: BranchGlyph, label: agent.branch || 'No branch' },
    { icon: CpuChipIcon, label: agent.modelLabel || 'Model set by the launcher' },
    { icon: HandRaisedIcon, label: `Mode: ${agent.mode}` },
  ]
  const tokens = agent.demo ? DEMO_CONTEXT.used : agent.goal?.tokens ?? null
  return (
    <>
      <Popover placement="bottom" alignment="end" width={340} label="Environment" content={
        <VStack gap={3} className="fl-env">
          <Text type="label" weight="semibold">Environment</Text>
          <VStack gap={1}>
            {rows.map((r) => (
              <Item key={r.label} density="compact" startContent={<Icon icon={r.icon} size="sm" color="secondary" />} label={r.label} endContent={r.end} />
            ))}
          </VStack>
          <Divider />
          <Text type="label" weight="semibold">Context</Text>
          {agent.demo ? (
            <>
              <HStack><Text>{Math.round((DEMO_CONTEXT.used / DEMO_CONTEXT.limit) * 100)}% used</Text><Spacer /><Text color="secondary">{fmtK(DEMO_CONTEXT.used)} / {fmtK(DEMO_CONTEXT.limit)}</Text></HStack>
              <ProgressBar label="Context used" isLabelHidden value={DEMO_CONTEXT.used} max={DEMO_CONTEXT.limit} />
              <VStack gap={1}>
                {DEMO_CONTEXT.parts.map(([name, n, color]) => (
                  <Item key={name} density="compact" startContent={<StatusDot variant={color} label={name} />} label={name} endContent={<HStack gap={3}><Text color="secondary">{fmtK(n)}</Text><Text color="secondary">{((n / DEMO_CONTEXT.limit) * 100).toFixed(1)}%</Text></HStack>} />
                ))}
              </VStack>
            </>
          ) : (
            <Text color="secondary">{tokens ? `${fmtK(tokens)} tokens used by this goal.` : 'Context usage is not reported for this agent.'}</Text>
          )}
        </VStack>
      }>
        {(trigger) => <Button label="Environment" variant="ghost" size="sm" isIconOnly icon={<Icon icon={ListBulletIcon} size="sm" />} {...trigger} />}
      </Popover>
    </>
  )
}

function PanelBar({ agent, view, setView, tabs, setTabs, onClose, onExpand }) {
  const toast = useToast()
  const { copy } = useClipboard({ announce: 'Copied' })
  const doc = agent.doc
  const soon = (what) => toast({ body: `${what} is not available yet`, uniqueID: `soon-${what}` })
  const open = (id) => {
    setTabs((t) => (t.includes(id) ? t : [...t, id]))
    setView(id)
  }
  const close = (id) => {
    const next = tabs.filter((t) => t !== id)
    setTabs(next)
    if (view === id) setView(next[0] ?? 'details')
  }
  const ch = agent.changes
  return (
    <Toolbar
      label="Panel"
      className="fl-panelbar"
      dividers={['bottom']}
      startContent={
        <HStack gap={1} vAlign="center">
          <TabList size="sm" value={view} onChange={setView} aria-label="Panel tabs">
            {tabs.map((id) => <Tab key={id} value={id} label={TAB_META[id].label} icon={<Icon icon={TAB_META[id].icon} size="sm" />} />)}
          </TabList>
          <DropdownMenu
            button={{ label: 'Open tabs', variant: 'ghost', size: 'sm', isIconOnly: true, icon: <Icon icon={ChevronDownIcon} size="sm" /> }}
            items={tabs.map((id) => ({
              label: TAB_META[id].label,
              icon: TAB_META[id].icon,
              onClick: () => setView(id),
              endContent: tabs.length > 1 ? <Icon icon={XMarkIcon} size="sm" color="secondary" /> : undefined,
            }))}
          />
          <DropdownMenu
            button={{ label: 'New tab', variant: 'ghost', size: 'sm', isIconOnly: true, icon: <Icon icon={PlusIcon2} size="sm" /> }}
            items={[
              { label: 'Changes', icon: CodeBracketSquareIcon, description: undefined, endContent: <HStack gap={2} vAlign="center">{ch && <><Delta added={`+${ch.added}`} removed={`−${ch.removed}`} /></>}<Kbd keys="⇧⌘D" /></HStack>, onClick: () => open('details') },
              { label: 'Browser', icon: GlobeAltIcon, endContent: <Kbd keys="⇧⌘B" />, onClick: () => open('browser') },
              { label: 'Files', icon: FolderIcon, endContent: <Kbd keys="⇧⌘F" />, onClick: () => open('files') },
              { label: 'Terminal', icon: TermIcon, endContent: <Kbd keys="⌘J" />, onClick: () => open('terminal') },
              { label: 'iOS Simulator', icon: ComputerDesktopIcon, onClick: () => soon('iOS Simulator') },
              { type: 'divider' },
              { label: 'New side chat', icon: ChatBubbleLeftEllipsisIcon, onClick: () => soon('Side chat') },
              { label: 'Background tasks', icon: RectangleStackIcon, onClick: () => soon('Background tasks') },
            ]}
          />
        </HStack>
      }
      endContent={
        <HStack gap={1} vAlign="center">
          {view === 'preview' && <Button label="Copy" variant="ghost" size="sm" isIconOnly isDisabled={!doc} icon={<Icon icon={ClipboardDocumentIcon} size="sm" />} onClick={() => doc && copy(doc.markdown).then((ok) => toast({ body: ok ? 'Copied' : 'Could not copy', uniqueID: 'copy' }))} />}
          {view === 'preview' && <Button label="Share" variant="ghost" size="sm" isIconOnly isDisabled={!doc} icon={<Icon icon={ShareIcon} size="sm" />} onClick={() => soon('Sharing')} />}
          <Button label="Close tab" variant="ghost" size="sm" isIconOnly icon={<Icon icon={TrashIcon} size="sm" />} onClick={() => close(view)} isDisabled={tabs.length < 2} />
          <Button label="Expand panel" variant="ghost" size="sm" isIconOnly icon={<Icon icon={ArrowsPointingOutIcon} size="sm" />} onClick={onExpand} />
          <Button label="Hide panel" variant="ghost" size="sm" isIconOnly icon={<Icon icon={PanelIcon} size="sm" />} onClick={onClose} />
        </HStack>
      }
    />
  )
}

function Preview({ agent, view }) {
  const doc = agent.doc
  if (view === 'details') return <Details agent={agent} />
  if (view === 'files') return <FilesView agent={agent} />
  if (view === 'terminal') return <TerminalView agent={agent} />
  if (view === 'browser') return <BrowserView />
  return (
    <Section variant="transparent" style={{ flex: 1, overflowY: 'auto' }}>
      {doc ? (
        <>
          <Text type="label" weight="semibold">{doc.title}</Text>
          <Text type="supporting" color="secondary">{doc.sub}</Text>
          <Markdown>{doc.markdown}</Markdown>
        </>
      ) : <Text color="secondary">Nothing to preview yet. The latest reply shows up here.</Text>}
    </Section>
  )
}

function Details({ agent }) {
  const { git, goal, approvals, changes } = agent
  const [open, setOpen] = useState(false)
  return (
    <VStack gap={0} className="fl-details">
      <VStack gap={1} className="fl-card">
        <Text as="h2" type="supporting" color="secondary" className="fl-h">Git tools</Text>
        <Item density="compact" startContent={<Icon icon={DocumentTextIcon} size="sm" />} label="Changes" onClick={() => setOpen((v) => !v)} endContent={changes ? <HStack gap={2}><Delta added={`+${changes.added}`} removed={`−${changes.removed}`} /></HStack> : undefined} />
        <Item density="compact" startContent={<Icon icon={BranchGlyph} size="sm" />} label={git?.error ? git.error : git?.branchLabel || 'no branch'} endContent={<Icon icon={ChevronDownIcon} size="sm" color="secondary" />} />
        <Item density="compact" startContent={<Icon icon={CommitGlyph} size="sm" />} label="Commit" endContent={<Icon icon={EllipsisHorizontalIcon} size="sm" color="secondary" />} />
        {open && git && !git.error && git.rows.map((r) => (
          <Item key={r.key} density="compact" startContent={<FileMark path={r.path} />} label={r.path} endContent={<Text type="supporting" color="secondary">{r.statusLabel}</Text>} />
        ))}
        {approvals.map((a) => (
          <Item key={a.id} density="compact" label={a.title} description={`${a.summary} ${a.expired ? 'Expired' : `Expires in ${Math.ceil(a.remainingMs / 1000)}s`}. Decide on the approvals page (link in your terminal).`} />
        ))}
      </VStack>
      <Divider />
      <VStack gap={1} className="fl-card">
        <HStack><Text as="h2" type="supporting" color="secondary" className="fl-h">Goal</Text><Spacer /><Text type="supporting" color="secondary">{goal?.statusLabel === 'Done' ? 'Complete' : goal?.statusLabel}</Text></HStack>
        {goal ? <Item density="compact" align="start" startContent={<Icon icon={ViewfinderCircleIcon} size="sm" />} label={goal.text} labelLines={3} description={goal.meta} /> : <Text color="secondary">No goal for this task.</Text>}
      </VStack>
      <Divider />
      <VStack gap={1} className="fl-card">
        <Text as="h2" type="supporting" color="secondary" className="fl-h">Progress</Text>
        {goal ? goal.checklist.map((i) => (
          <Item key={i.id} density="compact" align="start" className={i.done ? 'fl-check done' : 'fl-check'} startContent={<Icon icon={CheckCircleIcon} size="sm" />} label={i.label} labelLines={3} />
        )) : <Text color="secondary">Nothing to show yet.</Text>}
        {goal && goal.budget.ceiling > 0 && <Text type="supporting" color="secondary">Budget {goal.budget.used}/{goal.budget.ceiling} {goal.budget.unit}</Text>}
      </VStack>
    </VStack>
  )
}

function NewTaskDialog({ agent, isOpen, onOpenChange }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    const goal = text.trim()
    if (goal === '' || busy) return
    // Keep the text and the dialog until the task exists: a failed create must not lose the goal.
    setBusy(true)
    try {
      if (await agent.startTask(goal)) {
        setText('')
        onOpenChange(false)
      }
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog isOpen={isOpen} onOpenChange={onOpenChange} purpose="form" width={520}>
      <DialogHeader title="New Task" onOpenChange={onOpenChange} hasDivider />
      <VStack gap={3} style={{ padding: 16 }}>
        <TextArea label="Task goal" value={text} onChange={setText} rows={3} maxLength={500} placeholder="What should the agent do?" hasAutoFocus />
        <HStack gap={2} hAlign="end">
          <Button label="Cancel" variant="ghost" onClick={() => onOpenChange(false)} />
          <Button label="Start task" variant="primary" isDisabled={text.trim() === '' || busy} onClick={submit} />
        </HStack>
      </VStack>
    </Dialog>
  )
}

const keyFetch = (url, init = {}) => fetch(url, { ...init, credentials: 'same-origin' })

// Settings, built from the Astryx settings-dialog layout: a navigation rail with grouped panels, and one card per
// subject. Providers: pick the active one, then its base URL, API key and model. Profile: this local project.
const PROVIDER_ICON = ServerStackIcon

function ProviderPanel({ status, setStatus, onSaved }) {
  const providers = status?.providers ?? []
  const [tab, setTab] = useState(providers.find((p) => p.id === status?.active)?.id ?? providers[0]?.id ?? 'flisk')
  const [drafts, setDrafts] = useState({})
  const [keyValue, setKeyValue] = useState('')
  const [models, setModels] = useState({})
  const [loadingModels, setLoadingModels] = useState(false)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const current = providers.find((p) => p.id === tab) ?? providers[0]
  const draft = drafts[tab] ?? { baseUrl: current?.baseUrl ?? '', model: current?.model ?? '' }
  const setDraft = (patch) => setDrafts((d) => ({ ...d, [tab]: { ...draft, ...patch } }))

  useEffect(() => {
    setKeyValue('')
    setMessage('')
    if (!(current?.hasKey || current?.agent) || DEMO) return
    if (models[tab]) return
    setLoadingModels(true)
    call(keyFetch, `/api/models?provider=${encodeURIComponent(tab)}`)
      .then((r) => setModels((m) => ({ ...m, [tab]: r?.ok && Array.isArray(r.body?.models) ? r.body.models : [] })))
      .catch(() => setModels((m) => ({ ...m, [tab]: [] })))
      .finally(() => setLoadingModels(false))
  }, [tab])

  const save = async () => {
    setBusy(true)
    setMessage('')
    try {
      if (keyValue.trim() !== '') {
        const r = await call(keyFetch, '/api/key', { method: 'PUT', body: JSON.stringify({ key: keyValue, provider: tab }) })
        if (!r?.ok) { setMessage('That does not look like a valid key. Check for missing or extra characters.'); return }
        setKeyValue('')
      }
      const r = await call(keyFetch, '/api/settings', { method: 'PUT', body: JSON.stringify({ active: tab, providers: { [tab]: { baseUrl: draft.baseUrl, model: draft.model } } }) })
      if (!r?.ok) { setMessage('Check the base URL: https, or http on localhost only.'); return }
      setDrafts({})
      onSaved()
    } catch {
      setMessage('Could not save. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const modelOptions = (models[tab] && models[tab].length ? models[tab] : []).concat(draft.model && !(models[tab] ?? []).includes(draft.model) ? [draft.model] : [])
  const isActive = status?.active === tab
  return (
    <VStack gap={3}>
      <SegmentedControl value={tab} onChange={setTab} label="Provider">
        {providers.map((p) => <SegmentedControlItem key={p.id} value={p.id} label={p.label} />)}
      </SegmentedControl>
      <Card variant="muted" padding={3}>
        <VStack gap={3}>
          <HStack gap={3} vAlign="center" hAlign="between" style={{ width: '100%' }}>
            <VStack gap={0}>
              <Text type="label" weight="semibold">Use for chat</Text>
              <Text type="supporting" color="secondary">Chat runs on the active provider.</Text>
            </VStack>
            <Switch label="Use for chat" isLabelHidden value={isActive} onChange={(on) => on && save()} />
          </HStack>
          <Divider />
          {current?.agent ? <Text color="secondary">{current.note} {current.hasKey ? 'Claude Code was found on this computer. If it is not signed in, run claude auth login in a terminal.' : 'Claude Code was not found: install it, then run claude auth login in a terminal.'}</Text> : <>
          <HStack gap={3} vAlign="center" hAlign="between" style={{ width: '100%' }}>
            <Text type="label" weight="semibold">Base URL</Text>
            <TextInput label="Base URL" isLabelHidden value={draft.baseUrl} onChange={(v) => setDraft({ baseUrl: v })} width={260} autoComplete="off" />
          </HStack>
          <Divider />
          <HStack gap={3} vAlign="center" hAlign="between" style={{ width: '100%' }}>
            <VStack gap={0}>
              <Text type="label" weight="semibold">API key</Text>
              <Text type="supporting" color="secondary">{current?.hasKey ? 'Saved. Paste a new key to replace it.' : 'Not saved yet.'}</Text>
            </VStack>
            <TextInput label="API key" isLabelHidden type="password" value={keyValue} onChange={setKeyValue} placeholder={current?.hasKey ? 'Replace key' : 'Paste key'} autoComplete="off" width={260} />
          </HStack>
          </>}
          <Divider />
          <HStack gap={3} vAlign="center" hAlign="between" style={{ width: '100%' }}>
            <Text type="label" weight="semibold">Model</Text>
            <Selector label="Model" isLabelHidden value={draft.model} onChange={(v) => setDraft({ model: v })} options={modelOptions} isLoading={loadingModels} hasSearch={modelOptions.length > 8} placeholder={current?.hasKey || current?.agent ? 'Choose a model' : 'Save a key to list models'} width={260} />
          </HStack>
        </VStack>
      </Card>
      {message && <Text color="secondary">{message}</Text>}
      <HStack gap={2} hAlign="end">
        <Button label="Save" variant="primary" isDisabled={busy} isLoading={busy} onClick={save} />
      </HStack>
    </VStack>
  )
}

function ProfilePanel({ status }) {
  return (
    <VStack gap={3}>
      <Card variant="muted" padding={3}>
        <VStack gap={3}>
          <HStack gap={3} vAlign="center" hAlign="between" style={{ width: '100%' }}>
            <Text type="label" weight="semibold">Project folder</Text>
            <Text color="secondary">{status?.project || 'Not set'}</Text>
          </HStack>
          <Divider />
          <HStack gap={3} vAlign="center" hAlign="between" style={{ width: '100%' }}>
            <Text type="label" weight="semibold">Chat provider</Text>
            <Text color="secondary">{status?.providers?.find((p) => p.id === status?.active)?.label ?? 'Not set'}</Text>
          </HStack>
        </VStack>
      </Card>
      <Text type="supporting" color="secondary">This is a local profile. Accounts and sign-in are not part of this app yet.</Text>
    </VStack>
  )
}

// The settings dialog: a navigation rail of panels and the open panel. Status is loaded when it opens.
function SettingsDialog({ isOpen, onOpenChange, onChanged }) {
  const [panel, setPanel] = useState('providers')
  const [status, setStatus] = useState(null)
  const [loadError, setLoadError] = useState(false)
  const load = () => {
    if (DEMO) return
    call(keyFetch, '/api/status')
      .then((r) => { if (r?.ok) { setStatus(r.body); setLoadError(false) } else setLoadError(true) })
      .catch(() => setLoadError(true))
  }
  useEffect(() => { if (isOpen) load() }, [isOpen])
  return (
    <Dialog isOpen={isOpen} onOpenChange={onOpenChange} purpose="form" width={860}>
      <DialogHeader title="Settings" onOpenChange={onOpenChange} hasDivider />
      <HStack gap={0} style={{ minHeight: 420 }}>
        <VStack gap={0} style={{ width: 200, flexShrink: 0, overflow: 'hidden', padding: 8, borderRight: '1px solid var(--color-border)' }}>
          <SideNav aria-label="Settings sections">
            <SideNavSection title="Account" isHeaderHidden>
              <SideNavItem label="Profile" icon={UserCircleIcon} isSelected={panel === 'profile'} href="#" onClick={(e) => { e.preventDefault(); setPanel('profile') }} />
            </SideNavSection>
            <SideNavSection title="Workspace" isHeaderHidden>
              <SideNavItem label="Providers" icon={PROVIDER_ICON} isSelected={panel === 'providers'} href="#" onClick={(e) => { e.preventDefault(); setPanel('providers') }} />
            </SideNavSection>
          </SideNav>
        </VStack>
        <VStack gap={3} style={{ flex: 1, minWidth: 0, padding: 16 }}>
          <Heading level={2}>{panel === 'profile' ? 'Profile' : 'Providers'}</Heading>
          {loadError && <Text color="secondary">Could not load settings. Try again.</Text>}
          {panel === 'profile' ? <ProfilePanel status={status} /> : <ProviderPanel status={status} setStatus={setStatus} onSaved={() => { load(); onChanged(); onOpenChange(false) }} />}
        </VStack>
      </HStack>
    </Dialog>
  )
}

export function App() {
  const agent = useAgent()
  const toast = useToast()
  const [value, setValue] = useState('')
  const [newOpen, setNewOpen] = useState(false)
  const [keyOpen, setKeyOpen] = useState(false)
  useEffect(() => { if (!DEMO && agent.status.hasKey === false) setKeyOpen(true) }, [agent.status.hasKey])
  const [previewOpen, setPreviewOpen] = useState(true)
  const railRef = useRef(null)
  const [view, setView] = useState('details')
  const [tabs, setTabs] = useState(['details', 'preview'])
  const [wide, setWide] = useState(false)
  const resize = useResizable({ defaultSize: 262, minSize: 240, maxSize: 760, autoSaveId: 'flisk-preview-6' })
  const confirm = useImperativeAlertDialog()
  agent.onUndo = () =>
    confirm.show({
      title: `Undo all recorded changes for "${agent.active?.title || 'this task'}"?`,
      description: 'This restores the files the agent changed.',
      actionLabel: 'Undo',
      onAction: () => {
        confirm.hide()
        agent.undoAll()
      },
    })
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'n') {
        e.preventDefault()
        setNewOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <Card variant="transparent" padding={0} className="fl-window"><AppShell contentPadding={0} sideNav={<Rail agent={agent} handleRef={railRef} onNewTask={() => setNewOpen(true)} onOpenKey={() => setKeyOpen(true)} />}>
      <HStack className="fl-main" style={{ minWidth: 0, height: '100%' }}>
        <VStack style={{ flex: 1, minWidth: 0, height: '100%' }}>
        <Toolbar
          label="Task"
          dividers={['bottom']}
          startContent={
            <HStack gap={2} vAlign="center" className="fl-topleft">
              <Text as="h1" type="label" weight="semibold" className="fl-title">{agent.active ? agent.active.title || 'Untitled task' : 'No task selected'}</Text>
              <DropdownMenu
                button={{ label: 'Task actions', variant: 'ghost', size: 'sm', isIconOnly: true, icon: <Icon icon={ChevronDownIcon} size="sm" /> }}
                items={[{ label: 'Rename', isDisabled: true }, { label: 'Archive', isDisabled: true }]}
              />
              {(agent.demo ? 'gomoku-ai' : agent.status.project) && <Badge label={agent.demo ? 'gomoku-ai' : agent.status.project} icon={<Icon icon={FolderIcon} size="sm" />} />}
              {agent.branch && <Badge label={agent.branch} icon={<Icon icon={BranchGlyph} size="sm" />} />}
              <MoreMenu size="sm" label="More" items={[{ label: previewOpen ? 'Hide panel' : 'Show panel', onClick: () => setPreviewOpen((v) => !v) }]} />
            </HStack>
          }
          endContent={
            <HStack gap={1} vAlign="center">
              <DropdownMenu
                button={{ label: 'Open in', variant: 'ghost', size: 'sm', icon: <Icon icon={FolderOpenIcon} size="sm" />, isIconOnly: true }}
                items={[{ label: 'Finder', isDisabled: true }, { label: 'Terminal', isDisabled: true }]}
              />
              <Button label="Report a bug" className="fl-textbtn" variant="ghost" size="sm" icon={<Icon icon={BugAntIcon} size="sm" />} onClick={() => window.open('https://github.com/flisk-sh/code/issues/new?labels=bug&title=' + encodeURIComponent('Bug: '), '_blank', 'noopener')} />
              <Button label="Share" className="fl-textbtn" variant="ghost" size="sm" icon={<Icon icon={LinkIcon} size="sm" />} onClick={() => toast({ body: 'Sharing is not available yet', uniqueID: 'share-task' })} />
              <EnvironmentPopover agent={agent} />
              <Button label={previewOpen ? 'Hide panel' : 'Show panel'} className={previewOpen ? 'fl-panel-toggle is-open' : 'fl-panel-toggle'} variant="ghost" size="sm" isIconOnly icon={<Icon icon={PanelIcon} size="sm" />} onClick={() => setPreviewOpen((v) => !v)} />
            </HStack>
          }
        />
          <ChatLayout density="spacious" style={{ flex: 1, minHeight: 0 }} composer={<Composer agent={agent} value={value} setValue={setValue} onOpenSettings={() => setKeyOpen(true)} />}>
            {agent.activeId ? <Thread agent={agent} /> : <Landing onPick={setValue} />}
          </ChatLayout>
        </VStack>
        {previewOpen && (
          <>
            <ResizeHandle direction="horizontal" resizable={resize.props} isReversed hasDivider label="Resize panel" />
            <Section variant="transparent" padding={0} className="fl-preview" width={wide ? '60%' : resize.size} style={{ flexShrink: 0 }}>
              <VStack style={{ height: '100%' }}>
                <PanelBar agent={agent} view={view} setView={setView} tabs={tabs} setTabs={setTabs} onClose={() => setPreviewOpen(false)} onExpand={() => setWide((w) => !w)} />
                <Preview agent={agent} view={view} />
              </VStack>
            </Section>
          </>
        )}
      </HStack>
      {confirm.element}
      <NewTaskDialog agent={agent} isOpen={newOpen} onOpenChange={setNewOpen} />
      <SettingsDialog isOpen={keyOpen} onOpenChange={setKeyOpen} onChanged={agent.refreshStatus} />
    </AppShell></Card>
  )
}
