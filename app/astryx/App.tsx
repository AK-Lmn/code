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
import { ResizeHandle, useResizable } from '@astryxdesign/core/Resizable'
import { Section } from '@astryxdesign/core/Section'
import { SideNav, SideNavHeading, SideNavItem, SideNavSection } from '@astryxdesign/core/SideNav'
import { HStack, StackItem, VStack } from '@astryxdesign/core/Stack'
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
  AtSymbolIcon,
  BookOpenIcon,
  ClipboardDocumentIcon,
  Cog6ToothIcon,
  DocumentTextIcon,
  FolderPlusIcon,
  PaperClipIcon,
  PlusCircleIcon,
  PlusIcon,
  MicrophoneIcon,
  ShareIcon,
  SparklesIcon,
  UserCircleIcon,
  XMarkIcon,
  ArrowUturnLeftIcon,
  CodeBracketIcon,
} from '@heroicons/react/24/outline'
import { useAgent } from './agent'

const DOT = { idle: 'neutral', running: 'accent', done: 'success', stopped: 'warning' }
const MODES = [
  { value: 'plan', label: 'Plan' },
  { value: 'ask', label: 'Ask before changes' },
]
const EFFORTS = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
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

function TaskItem({ task, onSelect }) {
  const toast = useToast()
  return (
    <SideNavItem
      label={task.title}
      href="#"
      isSelected={task.active}
      onClick={(e) => {
        e.preventDefault()
        onSelect(task.id)
      }}
      endContent={
        <HStack gap={1} vAlign="center">
          <Text type="supporting" color="secondary">{task.time}</Text>
          <StatusDot variant={DOT[task.state]} label={task.stateLabel} isPulsing={task.state === 'running'} />
        </HStack>
      }
      actions={
        <MoreMenu
          size="sm"
          label="Task options"
          items={[{ label: 'Archive', onClick: () => toast({ body: 'Archiving is not available yet', uniqueID: 'archive' }) }]}
        />
      }
    />
  )
}

function Rail({ agent, onNewTask, handleRef }) {
  const toast = useToast()
  const groups = groupByProject(agent.tasks.map((t) => ({ ...t, project: agent.rawTasks.find((r) => String(r.id) === t.id)?.project })), agent.status.project)
  return (
    <SideNav
      handleRef={handleRef}
      collapsible
      resizable={{ defaultWidth: 210, minWidth: 170, maxWidth: 380, autoSaveId: 'flisk-rail-2' }}
      header={<SideNavHeading heading="AI Assistant" icon={<NavIcon icon={<Icon icon={SparklesIcon} size="sm" />} />} headingHref="#" />}
      footer={
        <SideNavSection title="Account" isHeaderHidden>
          <SideNavItem label={agent.demo ? 'Ryan Bot' : agent.status.project || 'Local project'} icon={UserCircleIcon} href="#" />
          <SideNavItem label="Settings" icon={Cog6ToothIcon} isDisabled />
        </SideNavSection>
      }>
      <SideNavSection title="Menu" isHeaderHidden>
        <SideNavItem label="New Task" icon={PlusCircleIcon} href="#" endContent={<Text type="supporting" color="secondary">⌘N</Text>} onClick={(e) => { e.preventDefault(); onNewTask() }} />
        <SideNavItem label="Open Workspace" icon={FolderPlusIcon} isDisabled />
        <SideNavItem label="Skills" icon={BookOpenIcon} isDisabled />
      </SideNavSection>
      <Divider />
      <SideNavSection title="Tasks">
        {groups.length === 0 && <Text type="supporting" color="secondary">No tasks yet. Start one with New Task.</Text>}
        {groups.map(([name, items]) => (
          <SideNavItem key={name} label={name} icon={CodeBracketIcon} collapsible={{ defaultIsCollapsed: false }}>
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

function Thread({ agent }) {
  const toast = useToast()
  if (!agent.activeId) return null
  return (
    <ChatMessageList>
      {agent.rows.map((row) => {
        if (row.kind === 'group') {
          return (
            <ChatMessage key={row.key} sender="assistant">
              <ChatToolCalls
                calls={row.items.map((it) => ({
                  name: row.verb,
                  target: it.preview,
                  status: /Failed$/.test(it.text) ? 'error' : 'complete',
                }))}
              />
            </ChatMessage>
          )
        }
        if (row.role === 'user') {
          return (
            <ChatMessage key={row.key} sender="user">
              <ChatMessageBubble>{row.text}</ChatMessageBubble>
            </ChatMessage>
          )
        }
        return (
          <ChatMessage key={row.key} sender="assistant" avatar={<Avatar name="Assistant" size="sm" />}>
            <ChatMessageBubble variant="ghost">
              <Markdown density="compact">{row.text}</Markdown>
            </ChatMessageBubble>
          </ChatMessage>
        )
      })}
      {agent.changes && !agent.changes.empty && (
        <ChatMessage sender="assistant">
          <Card variant="muted" padding={3} width="100%">
            <VStack gap={2}>
              <HStack gap={2} vAlign="center">
                <StackItem size="fill">
                  <Text type="label" weight="semibold">{agent.changes.title}</Text>
                </StackItem>
                <Text type="supporting" color="success">{agent.changes.stat.split(' ')[0]}</Text><Text type="supporting" color="error">{agent.changes.stat.split(' ')[1]}</Text>
                <Button label="Undo" variant="ghost" size="sm" icon={<Icon icon={ArrowUturnLeftIcon} size="sm" />} onClick={() => agent.onUndo()} />
              </HStack>
              {agent.changes.files.map((f) => (
                <HStack key={f.path} gap={2}>
                  <StackItem size="fill"><Text type="supporting">{f.path}</Text></StackItem>
                  <Text type="supporting" color="success">+{f.added}</Text><Text type="supporting" color="error">-{f.removed}</Text>
                </HStack>
              ))}
            </VStack>
          </Card>
        </ChatMessage>
      )}
      {agent.undo && <ChatSystemMessage>{agent.undo.title}{agent.undo.reason ? `: ${agent.undo.reason}` : ''}</ChatSystemMessage>}
      {agent.running && agent.active?.state === 'running' && <ChatSystemMessage>Working…</ChatSystemMessage>}
    </ChatMessageList>
  )
}

function Composer({ agent, value, setValue }) {
  const toast = useToast()
  const mode = MODES.find((m) => m.value === agent.mode) ?? MODES[0]
  const effort = EFFORTS.find((m) => m.value === agent.effort) ?? EFFORTS[1]
  const soon = (what) => toast({ body: `${what} is not available yet`, uniqueID: what })
  return (
    <ChatComposer
      value={value}
      onChange={setValue}
      onSubmit={async (text) => {
        if (agent.demo) return
        const ok = await agent.send(text)
        if (ok) setValue('')
      }}
      placeholder={agent.activeId ? 'Ask for follow-up changes' : 'Describe a task to start'}
      status={agent.notice ? { type: 'error', message: agent.notice } : undefined}
      headerActions={
        <>
          <Button label="Add attachment" variant="ghost" size="sm" isIconOnly icon={<Icon icon={PlusIcon} size="sm" />} onClick={() => soon('Attachments')} />
          <Button label="Mention" variant="ghost" size="sm" isIconOnly icon={<Icon icon={AtSymbolIcon} size="sm" />} onClick={() => soon('Mentions')} />
          <Button label="Attach file" variant="ghost" size="sm" isIconOnly icon={<Icon icon={PaperClipIcon} size="sm" />} onClick={() => soon('Attachments')} />
        </>
      }
      sendActions={<Button label="Voice input" variant="ghost" size="sm" isIconOnly icon={<Icon icon={MicrophoneIcon} size="sm" />} onClick={() => soon('Voice input')} />}
      footerActions={
        <>
          <DropdownMenu
            button={{ label: mode.label, variant: 'ghost', size: 'sm', icon: <Icon icon={HandRaisedIcon} size="sm" />, children: mode.label }}
            items={MODES.map((m) => ({ label: m.label, onClick: () => agent.setMode(m.value) }))}
          />
          <DropdownMenu
            button={{ label: agent.modelLabel || 'Model', variant: 'ghost', size: 'sm', icon: <Icon icon={SparklesIcon} size="sm" />, children: agent.modelLabel || 'Model' }}
            items={[{ label: agent.modelLabel || 'Model set by the launcher', isDisabled: true }]}
          />
          <DropdownMenu
            button={{ label: effort.label, variant: 'ghost', size: 'sm', icon: <Icon icon={BoltIcon} size="sm" />, children: agent.demo && effort.value === 'high' ? 'Max' : effort.label }}
            items={EFFORTS.map((m) => ({ label: m.label, onClick: () => agent.setEffort(m.value) }))}
          />
        </>
      }
    />
  )
}

function Preview({ agent, onClose }) {
  const toast = useToast()
  const { copy } = useClipboard({ announce: 'Copied' })
  const [tab, setTab] = useState('preview')
  const doc = agent.doc
  return (
    <>
      <Toolbar
        label="Preview actions"
        dividers={['bottom']}
        startContent={
          <HStack gap={3} vAlign="center">
            <Icon icon={DocumentTextIcon} size="sm" color="secondary" />
            <VStack gap={0}>
              <Text type="label" weight="semibold">{doc?.title ?? 'Preview'}</Text>
              <Text type="supporting" color="secondary">{doc?.sub ?? 'Nothing to preview yet'}</Text>
            </VStack>
          </HStack>
        }
        endContent={
          <>
            <Button label="Copy" variant="ghost" size="sm" isIconOnly isDisabled={!doc} icon={<Icon icon={ClipboardDocumentIcon} size="sm" />} onClick={() => doc && copy(doc.markdown).then((ok) => toast({ body: ok ? 'Copied' : 'Could not copy', uniqueID: 'copy' }))} />
            <Button label="Share" variant="ghost" size="sm" isIconOnly isDisabled={!doc} icon={<Icon icon={ShareIcon} size="sm" />} onClick={() => toast({ body: 'Sharing is not available yet', uniqueID: 'share' })} />
            <Button label="Close panel" variant="ghost" size="sm" isIconOnly icon={<Icon icon={XMarkIcon} size="sm" />} onClick={onClose} />
          </>
        }
      />
      <TabList value={tab} onChange={setTab} hasDivider aria-label="Right panel view">
        <Tab value="preview" label="Preview" />
        <Tab value="details" label="Details" />
      </TabList>
      <Section variant="transparent" style={{ flex: 1, overflowY: 'auto' }}>
        {tab === 'preview' ? (
          doc ? <Markdown>{doc.markdown}</Markdown> : <Text color="secondary">Nothing to preview yet. The latest reply shows up here.</Text>
        ) : (
          <Details agent={agent} />
        )}
      </Section>
    </>
  )
}

function Details({ agent }) {
  const { git, goal, approvals } = agent
  return (
    <VStack gap={4}>
      <Card variant="muted" padding={3}>
        <VStack gap={2}>
          <Text type="label" weight="semibold">Git tools</Text>
          {git?.error ? <Text color="secondary">{git.error}</Text> : (
            <>
              <HStack gap={2}><Badge label={git?.branchLabel || 'no branch'} /><Text type="supporting" color="secondary">{git?.syncLabel}</Text></HStack>
              <Text type="supporting" color="secondary">{git?.empty ? git.emptyText : git?.summary}</Text>
              {git?.rows.map((r) => (
                <HStack key={r.key} gap={2}>
                  <StackItem size="fill"><Text type="supporting">{r.path}</Text></StackItem>
                  <Text type="supporting" color="secondary">{r.statusLabel} {r.stats}</Text>
                </HStack>
              ))}
            </>
          )}
          <Divider />
          <Text type="label" weight="semibold">Approvals</Text>
          {approvals.length === 0 ? <Text type="supporting" color="secondary">Nothing waiting for approval.</Text> : approvals.map((a) => (
            <VStack key={a.id} gap={0.5}>
              <Text weight="semibold">{a.title}</Text>
              <Text type="supporting" color="secondary">{a.summary}</Text>
              <Text type="supporting" color="secondary">{a.expired ? 'Expired' : `Expires in ${Math.ceil(a.remainingMs / 1000)}s`}. Decide on the approvals page (link in your terminal).</Text>
            </VStack>
          ))}
        </VStack>
      </Card>
      <Card variant="muted" padding={3}>
        <VStack gap={2}>
          <Text type="label" weight="semibold">Goal</Text>
          {goal ? (
            <>
              <Text>{goal.text}</Text>
              <Badge label={goal.statusLabel || 'Not started'} />
              {goal.lastVerify && <Text type="supporting" color="secondary">{goal.lastVerify.label}: {goal.lastVerify.detail}</Text>}
            </>
          ) : <Text type="supporting" color="secondary">No goal for this task.</Text>}
        </VStack>
      </Card>
      <Card variant="muted" padding={3}>
        <VStack gap={2}>
          <Text type="label" weight="semibold">Progress</Text>
          {goal ? (
            <>
              <ProgressBar label="Checklist" value={goal.progress.percent} />
              <Text type="supporting" color="secondary">{goal.meta}</Text>
              {goal.checklist.map((i) => <Text key={i.id} type="supporting" color={i.done ? 'secondary' : undefined}>{i.done ? '✓' : '○'} {i.label}</Text>)}
              {goal.budget.ceiling > 0 && <Text type="supporting" color="secondary">Budget {goal.budget.used}/{goal.budget.ceiling} {goal.budget.unit}</Text>}
            </>
          ) : <Text type="supporting" color="secondary">Nothing to show yet.</Text>}
        </VStack>
      </Card>
    </VStack>
  )
}

function NewTaskDialog({ agent, isOpen, onOpenChange }) {
  const [text, setText] = useState('')
  const submit = async () => {
    const goal = text.trim()
    if (goal === '') return
    setText('')
    onOpenChange(false)
    await agent.startTask(goal)
  }
  return (
    <Dialog isOpen={isOpen} onOpenChange={onOpenChange} purpose="form" width={520}>
      <DialogHeader title="New Task" onOpenChange={onOpenChange} hasDivider />
      <VStack gap={3} style={{ padding: 16 }}>
        <TextArea label="Task goal" value={text} onChange={setText} rows={3} maxLength={500} placeholder="What should the agent do?" hasAutoFocus />
        <HStack gap={2} hAlign="end">
          <Button label="Cancel" variant="ghost" onClick={() => onOpenChange(false)} />
          <Button label="Start task" variant="primary" isDisabled={text.trim() === ''} onClick={submit} />
        </HStack>
      </VStack>
    </Dialog>
  )
}

export function App() {
  const agent = useAgent()
  const [value, setValue] = useState('')
  const [newOpen, setNewOpen] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(true)
  const railRef = useRef(null)
  const resize = useResizable({ defaultSize: 250, minSize: 220, maxSize: 700, autoSaveId: 'flisk-preview-2' })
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
    <AppShell contentPadding={0} sideNav={<Rail agent={agent} handleRef={railRef} onNewTask={() => setNewOpen(true)} />}>
      <HStack height="100%" style={{ minHeight: 0 }}>
        <VStack className="fl-main" style={{ flex: 1, minWidth: 0, height: '100%' }}>
          <Toolbar
            label="Task"
            dividers={['bottom']}
            startContent={
              <HStack gap={1} vAlign="center">
                <Button label="Toggle sidebar" variant="ghost" size="sm" isIconOnly icon={<Icon icon={Bars3Icon} size="sm" />} onClick={() => railRef.current?.getCollapseState()?.toggle()} />
                <Button label="Back" variant="ghost" size="sm" isIconOnly isDisabled icon={<Icon icon={ArrowLeftIcon} size="sm" />} />
                <Button label="Forward" variant="ghost" size="sm" isIconOnly isDisabled icon={<Icon icon={ArrowRightIcon} size="sm" />} />
                <Text as="h1" type="label" weight="semibold">{agent.active ? agent.active.title || 'Untitled task' : 'No task selected'}</Text>
              </HStack>
            }
            endContent={
              <HStack gap={2} vAlign="center">
                {(agent.demo ? 'gomoku-ai' : agent.status.project) && <Badge label={agent.demo ? 'gomoku-ai' : agent.status.project} />}
                {agent.branch && <Badge label={agent.branch} />}
                <MoreMenu size="sm" label="More" items={[{ label: previewOpen ? 'Hide preview' : 'Show preview', onClick: () => setPreviewOpen((v) => !v) }]} />
                <Button label="Terminal" variant="ghost" size="sm" isIconOnly isDisabled icon={<Icon icon={CommandLineIcon} size="sm" />} />
                <Button label={previewOpen ? 'Hide preview' : 'Show preview'} variant="ghost" size="sm" isIconOnly icon={<Icon icon={ViewColumnsIcon} size="sm" />} onClick={() => setPreviewOpen((v) => !v)} />
              </HStack>
            }
          />
          <ChatLayout density="spacious" style={{ flex: 1, minHeight: 0 }} composer={<Composer agent={agent} value={value} setValue={setValue} />}>
            {agent.activeId ? <Thread agent={agent} /> : <Landing onPick={setValue} />}
          </ChatLayout>
        </VStack>
        {previewOpen && (
          <>
            <ResizeHandle direction="horizontal" resizable={resize.props} isReversed pillPlacement="start" hasDivider label="Resize preview" />
            <div className="fl-preview" style={{ width: resize.size }}>
              <Card variant="transparent" height="100%" style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
                <Preview agent={agent} onClose={() => setPreviewOpen(false)} />
              </Card>
            </div>
          </>
        )}
      </HStack>
      {confirm.element}
      <NewTaskDialog agent={agent} isOpen={newOpen} onOpenChange={setNewOpen} />
    </AppShell>
  )
}
