import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { ArrowRight, Copy, Download, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { api, ApiError, errorMessage } from '@/lib/api'
import type { VersionDiff } from '@/lib/types'
import { QueryError } from '@/components/shared'
import { KindChip } from '@/components/rz/KindChip'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { cn } from '@/lib/utils'

function VersionSelect({
  label,
  value,
  versions,
  onChange,
}: {
  label: string
  value: string
  versions: string[]
  onChange: (v: string) => void
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={`${label} version`} className="w-44 font-mono">
        <SelectValue placeholder="Select version" />
      </SelectTrigger>
      <SelectContent>
        {versions.map((v) => (
          <SelectItem key={v} value={v} className="font-mono">
            {v}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

const GLYPH = {
  added: { ch: '+', cls: 'text-success', chip: 'bg-success-muted text-success' },
  changed: { ch: '~', cls: 'text-warning', chip: 'bg-warning-muted text-warning' },
  removed: { ch: '−', cls: 'text-destructive', chip: 'bg-destructive-muted text-destructive' },
}

// "table:public.x" -> kind "table", name "public.x"
function splitId(id: string) {
  const i = id.indexOf(':')
  return i < 0 ? { kind: 'other', name: id } : { kind: id.slice(0, i), name: id.slice(i + 1) }
}

function Section({
  title,
  type,
  nodes,
  projectId,
  onNavigate,
}: {
  title: string
  type: keyof typeof GLYPH
  nodes: string[]
  projectId: number
  onNavigate: () => void
}) {
  if (!nodes.length) return null
  const g = GLYPH[type]
  return (
    <section>
      <h3 className="mb-2 flex items-center gap-2 text-sm font-medium">
        {title}
        <span className={cn('rounded-md px-1.5 text-xs', g.chip)}>{nodes.length}</span>
      </h3>
      <ul className="divide-y rounded-lg border bg-card">
        {nodes.map((id) => {
          const { kind, name } = splitId(id)
          return (
            <li key={id} className="flex items-center gap-3 px-3 py-1.5">
              <span className={cn('w-3 text-center font-mono text-xs', g.cls)}>{g.ch}</span>
              <KindChip kind={kind} />
              {type === 'removed' ? (
                <span className="break-all font-mono text-[13px]">{name}</span>
              ) : (
                <Link
                  to={`/projects/${projectId}/nodes/${encodeURIComponent(id)}`}
                  onClick={onNavigate}
                  className="break-all font-mono text-[13px] hover:underline"
                >
                  {name}
                </Link>
              )}
              {type === 'removed' && (
                <span className="ml-auto inline-flex h-5 items-center gap-1 rounded-md bg-destructive-muted px-1.5 font-mono text-[11px] text-destructive">
                  <TriangleAlert className="size-3" /> DELETES_DATA
                </span>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

type SqlNode = { node: string; change: 'added' | 'changed' | 'removed'; from_sql?: string | null; to_sql?: string | null }
type Line = { t: ' ' | '+' | '-' | '#'; s: string }

const lines = (s?: string | null) => (s ? s.replace(/\n+$/, '').split('\n') : [])

// ponytail: trims common head/tail and marks the middle -/+ ; not a true LCS diff.
function nodeLines(n: SqlNode): Line[] {
  const a = lines(n.from_sql)
  const b = lines(n.to_sql)
  let h = 0
  while (h < a.length && h < b.length && a[h] === b[h]) h++
  let t = 0
  while (t < a.length - h && t < b.length - h && a[a.length - 1 - t] === b[b.length - 1 - t]) t++
  return [
    { t: '#', s: `-- ${n.change === 'added' ? '+' : n.change === 'removed' ? '-' : '~'} ${n.change} · ${n.node}` },
    ...a.slice(0, h).map((s): Line => ({ t: ' ', s })),
    ...a.slice(h, a.length - t).map((s): Line => ({ t: '-', s })),
    ...b.slice(h, b.length - t).map((s): Line => ({ t: '+', s })),
    ...a.slice(a.length - t).map((s): Line => ({ t: ' ', s })),
  ]
}

const rowCls = { '+': 'bg-success-muted', '-': 'bg-destructive-muted', ' ': '', '#': 'text-muted-foreground' }

function Gutter({ n }: { n: number | string }) {
  return <span className="w-9 shrink-0 select-none pr-3 text-right text-muted-foreground">{n}</span>
}

function SqlError({ error }: { error: unknown }) {
  const code = error instanceof ApiError ? error.code : 'ERROR'
  return (
    <div className="flex items-start gap-3 rounded-lg border bg-destructive-muted p-4 text-sm">
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
      <div className="min-w-0">
        <div className="font-medium text-destructive">SQL diff unavailable</div>
        <p className="mt-0.5 break-words text-muted-foreground">{errorMessage(error)}</p>
        <code className="mt-2 inline-block rounded-md bg-background px-1.5 py-0.5 font-mono text-[11px] text-destructive">{code}</code>
      </div>
    </div>
  )
}

function SqlDiff({ projectId, from, to }: { projectId: number; from: string; to: string }) {
  const [view, setView] = useState('unified')
  const [show, setShow] = useState('all')
  const q = useQuery({
    queryKey: ['version-diff-sql', projectId, from, to],
    queryFn: () =>
      api.get<SqlNode[]>(
        `/projects/${projectId}/versions/diff/sql?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
      ),
    staleTime: Infinity,
    retry: false,
  })
  const all = q.data ?? []
  const shown = useMemo(() => (show === 'all' ? all : all.filter((n) => n.change === show)), [all, show])
  const rows = useMemo(() => shown.flatMap(nodeLines), [shown])
  if (q.isLoading) return <Skeleton className="h-40 w-full" />
  if (q.error) return <SqlError error={q.error} />
  if (!all.length) return <p className="text-sm text-muted-foreground">No SQL differences between these versions.</p>

  const plus = rows.filter((r) => r.t === '+').length
  const minus = rows.filter((r) => r.t === '-').length
  const text = rows.map((r) => r.s).join('\n')
  const left = rows.filter((r) => r.t !== '+')
  const right = rows.filter((r) => r.t !== '-')
  const code = (r: Line, n: number) => (
    <div key={n} className={cn('flex whitespace-pre', rowCls[r.t])}>
      <Gutter n={n + 1} />
      <span className="w-4 shrink-0 select-none">{r.t === '+' || r.t === '-' ? r.t : ''}</span>
      <span>{r.s}</span>
    </div>
  )

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Select value={show} onValueChange={setShow}>
          <SelectTrigger aria-label="Show" className="w-44">
            <span className="text-muted-foreground">Show</span>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All {all.length} nodes</SelectItem>
            <SelectItem value="added">Added</SelectItem>
            <SelectItem value="changed">Changed</SelectItem>
            <SelectItem value="removed">Removed</SelectItem>
          </SelectContent>
        </Select>
        <ToggleGroup type="single" variant="outline" value={view} onValueChange={(v) => v && setView(v)}>
          <ToggleGroupItem value="unified">Unified</ToggleGroupItem>
          <ToggleGroupItem value="split">Split</ToggleGroupItem>
        </ToggleGroup>
        <span className="ml-auto flex gap-1.5 font-mono text-xs">
          <span className="rounded-md bg-success-muted px-1.5 text-success">+{plus}</span>
          <span className="rounded-md bg-destructive-muted px-1.5 text-destructive">−{minus}</span>
        </span>
      </div>
      <div className="overflow-hidden rounded-lg border bg-code">
        <div className="flex items-center gap-2 border-b px-3 py-1.5 font-mono text-xs text-muted-foreground">
          <span>
            db/ · {from} → {to} · {rows.length} lines
          </span>
          <span className="ml-auto flex gap-1">
            <Button
              size="xs"
              variant="ghost"
              onClick={() => navigator.clipboard.writeText(text).then(() => toast.success('SQL copied'))}
            >
              <Copy /> Copy
            </Button>
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                const a = document.createElement('a')
                a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }))
                a.download = `${from.replace(/\W+/g, '_')}-${to.replace(/\W+/g, '_')}.sql`
                a.click()
                URL.revokeObjectURL(a.href)
              }}
            >
              <Download /> Download .sql
            </Button>
          </span>
        </div>
        <div className="max-h-[40vh] overflow-auto">
          {view === 'unified' ? (
            <div className="min-w-max py-1 font-mono text-xs leading-[18px]">{rows.map(code)}</div>
          ) : (
            <div className="grid grid-cols-2 divide-x py-1 font-mono text-xs leading-[18px]">
              <div className="min-w-0 overflow-x-auto">{left.map(code)}</div>
              <div className="min-w-0 overflow-x-auto">{right.map(code)}</div>
            </div>
          )}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        This is the schema diff between the two versions. The SQL a target runs comes from its plan.
      </p>
    </div>
  )
}

/** Dialog comparing two versions of a project (GET /projects/:id/versions/diff). */
export function VersionDiffDialog({
  projectId,
  versions,
  initialFrom,
  initialTo,
  open,
  onOpenChange,
}: {
  projectId: number
  versions: string[]
  initialFrom?: string
  initialTo?: string
  open: boolean
  onOpenChange: (o: boolean) => void
}) {
  const [from, setFrom] = useState(initialFrom ?? '')
  const [to, setTo] = useState(initialTo ?? '')
  const [tab, setTab] = useState('summary')

  useEffect(() => {
    if (open) {
      setFrom(initialFrom ?? '')
      setTo(initialTo ?? '')
    }
  }, [open, initialFrom, initialTo])

  const enabled = open && !!from && !!to && from !== to
  const q = useQuery({
    queryKey: ['version-diff', projectId, from, to],
    queryFn: () =>
      api.get<VersionDiff>(
        `/projects/${projectId}/versions/diff?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
      ),
    enabled,
    staleTime: Infinity,
  })

  const added = q.data?.added ?? []
  const changed = q.data?.changed ?? []
  const removed = q.data?.removed ?? []
  const close = () => onOpenChange(false)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn('gap-4 p-6', tab === 'sql' ? 'sm:max-w-[880px]' : 'sm:max-w-[720px]')}>
        <DialogHeader>
          <DialogTitle>Version diff</DialogTitle>
          <DialogDescription>
            {enabled && q.data
              ? `${from} → ${to} · ${added.length + changed.length + removed.length} nodes differ`
              : 'Schema nodes added, changed or removed between two versions.'}
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-2">
          <VersionSelect label="From" value={from} versions={versions} onChange={setFrom} />
          <button
            type="button"
            aria-label="Swap versions"
            className="text-muted-foreground hover:text-foreground"
            onClick={() => {
              setFrom(to)
              setTo(from)
            }}
          >
            <ArrowRight className="size-4" />
          </button>
          <VersionSelect label="To" value={to} versions={versions} onChange={setTo} />
          <ToggleGroup
            type="single"
            variant="outline"
            className="ml-auto"
            value={tab}
            onValueChange={(v) => v && setTab(v)}
          >
            <ToggleGroupItem value="summary">Summary</ToggleGroupItem>
            <ToggleGroupItem value="sql">SQL</ToggleGroupItem>
          </ToggleGroup>
        </div>

        {tab === 'sql' ? (
          enabled && <SqlDiff projectId={projectId} from={from} to={to} />
        ) : (
          <div className="space-y-3">
            {(!from || !to) && <p className="text-sm text-muted-foreground">Pick a From and To version.</p>}
            {from && to && from === to && (
              <p className="text-sm text-muted-foreground">Pick two different versions to compare.</p>
            )}
            {q.isLoading && <Skeleton className="h-24 w-full" />}
            <QueryError error={q.error} />
            {q.data &&
              (!added.length && !changed.length && !removed.length ? (
                <p className="text-sm text-muted-foreground">No schema differences between these versions.</p>
              ) : (
                <div className="max-h-[50vh] space-y-5 overflow-y-auto">
                  <Section title="Added" type="added" nodes={added} projectId={projectId} onNavigate={close} />
                  <Section title="Changed" type="changed" nodes={changed} projectId={projectId} onNavigate={close} />
                  <Section title="Removed" type="removed" nodes={removed} projectId={projectId} onNavigate={close} />
                </div>
              ))}
          </div>
        )}
        <div className="flex justify-end">
          <Button variant="outline" asChild>
            <Link to={`/projects/${projectId}?tab=lineage`} onClick={close}>
              Open in Lineage
            </Link>
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
