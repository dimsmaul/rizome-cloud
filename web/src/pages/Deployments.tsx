import { useQuery } from '@tanstack/react-query'
import { Download, Funnel, Search, X } from 'lucide-react'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { QueryError, fmtTime, shortHash } from '@/components/shared'
import { EmptyState } from '@/components/rz/EmptyState'
import { PageHeader } from '@/components/rz/PageHeader'
import { StatusBadge } from '@/components/rz/StatusBadge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { api } from '@/lib/api'
import type { Deployment, Plan, PlanStatus, Project, Target } from '@/lib/types'

const ALL = 'all'
const STATUSES: PlanStatus[] = ['pending', 'ready', 'blocked', 'failed', 'approved', 'applying', 'applied', 'apply_failed']
const FILTER_KEYS = ['status', 'project', 'target', 'from', 'to', 'created_by'] as const

const looksLikeSha = (s: string) => /^[0-9a-f]{12,}$/i.test(s)

function Pick({ value, onChange, label, placeholder, items, disabled }: {
  value: string
  onChange: (v: string) => void
  label: string
  placeholder: string
  items: { value: string; label: string }[]
  disabled?: boolean
}) {
  return (
    <Select value={value || ALL} onValueChange={(v) => onChange(v === ALL ? '' : v)} disabled={disabled}>
      <SelectTrigger className="w-40" aria-label={label}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{placeholder}</SelectItem>
        {items.map((i) => (
          <SelectItem key={i.value} value={i.value}>
            {i.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function csvCell(v: unknown) {
  const s = v == null ? '' : String(v)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

function exportCsv(rows: Deployment[]) {
  const head = ['run', 'project', 'target', 'environment', 'profile', 'to', 'status', 'changes', 'hazards', 'created_by', 'created_at', 'approved_by', 'applied_at', 'error']
  const lines = rows.map((d) =>
    [d.plan_id, d.project_name, d.target_name, d.environment, d.profile, d.to, d.status, d.changes, (d.hazards ?? []).join(' '), d.created_by, d.created_at, d.approved_by, d.applied_at, d.error]
      .map(csvCell)
      .join(','),
  )
  const url = URL.createObjectURL(new Blob([[head.join(','), ...lines].join('\n')], { type: 'text/csv' }))
  const a = document.createElement('a')
  a.href = url
  a.download = 'deployments.csv'
  a.click()
  URL.revokeObjectURL(url)
}

function RunDetail({ d, onClose }: { d: Deployment | null; onClose: () => void }) {
  const plan = useQuery({
    queryKey: ['plans', d?.plan_id],
    queryFn: () => api.get<Plan>(`/plans/${d!.plan_id}`),
    enabled: !!d,
  })
  const p = plan.data
  const steps = p?.result?.plan?.steps ?? []
  const Row = ({ k, children }: { k: string; children: React.ReactNode }) => (
    <div className="flex justify-between gap-4 py-1 text-sm">
      <span className="text-muted-foreground">{k}</span>
      <span className="min-w-0 text-right break-words">{children}</span>
    </div>
  )
  return (
    <Sheet open={!!d} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full gap-0 sm:max-w-lg">
        {d && (
          <>
            <SheetHeader className="border-b">
              <div className="flex items-start justify-between gap-2 pr-8">
                <div>
                  <SheetTitle>Run #{d.plan_id}</SheetTitle>
                  <SheetDescription>{fmtTime(d.applied_at ?? d.created_at)}</SheetDescription>
                </div>
                <Button asChild variant="outline" size="sm">
                  <Link to={`/plans/${d.plan_id}`}>Open plan #{d.plan_id}</Link>
                </Button>
              </div>
            </SheetHeader>
            <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
              <div className="space-y-4 p-4">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <StatusBadge status={d.status} />
                  <Badge variant="outline">{d.environment}</Badge>
                  <span className="font-mono text-xs">{d.project_name} → {d.target_name}</span>
                </div>
                {(d.error || !!p?.errors?.length) && (
                  <div className="bg-destructive-muted text-destructive rounded-md p-3 text-sm">
                    {d.error ?? p?.errors?.map((e) => e.message).join('; ')}
                  </div>
                )}
                <div>
                  <Row k="Plan"><span className="font-mono">#{d.plan_id}</span></Row>
                  <Row k="To"><span className="font-mono">{looksLikeSha(d.to) ? shortHash(d.to) : d.to || '—'}</span></Row>
                  <Row k="Commit"><span className="font-mono">{shortHash(d.commit)}</span></Row>
                  <Row k="Created">{fmtTime(d.created_at)} · {d.created_by}</Row>
                  <Row k="Applied">{fmtTime(d.applied_at)}</Row>
                </div>
                <div className="border-t pt-3">
                  <h3 className="mb-2 text-sm font-medium">Approvals</h3>
                  {d.approved_by ? (
                    <div className="text-sm">
                      {d.approved_by} <span className="text-muted-foreground text-xs">· {fmtTime(d.approved_at ?? p?.approved_at)}</span>
                    </div>
                  ) : (
                    <div className="text-muted-foreground text-sm">not required</div>
                  )}
                  {!!p?.approved_hazards?.length && (
                    <>
                      <h3 className="mt-3 mb-2 text-sm font-medium">Hazards approved</h3>
                      <div className="flex flex-wrap gap-1">
                        {p.approved_hazards.map((h) => (
                          <Badge key={h} variant={h === 'DELETES_DATA' ? 'destructive' : 'outline'}>{h}</Badge>
                        ))}
                      </div>
                    </>
                  )}
                </div>
                <div className="border-t pt-3">
                  <h3 className="mb-2 text-sm font-medium">Steps</h3>
                  {plan.isLoading ? (
                    <Skeleton className="h-24 w-full" />
                  ) : (
                    <>
                      <QueryError error={plan.error} />
                      {steps.length === 0 && !plan.error && <div className="text-muted-foreground text-sm">No steps.</div>}
                      <ol className="space-y-1">
                        {steps.map((s, i) => (
                          <li key={i} className="flex gap-2 font-mono text-xs">
                            <span className="text-muted-foreground">{String(i + 1).padStart(2, '0')}</span>
                            <span className="min-w-0 truncate" title={(s.statements ?? []).join('\n')}>{s.node ?? s.statements?.[0] ?? '(no statements)'}</span>
                          </li>
                        ))}
                      </ol>
                    </>
                  )}
                </div>
                {p?.log && (
                  <details className="border-t pt-3">
                    <summary className="cursor-pointer text-sm font-medium">Full log</summary>
                    <pre className="bg-code mt-2 max-h-96 overflow-auto rounded-md p-3 font-mono text-xs whitespace-pre-wrap">{p.log}</pre>
                  </details>
                )}
              </div>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}

export default function DeploymentsPage() {
  const [params, setParams] = useSearchParams()
  const get = (k: string) => params.get(k) ?? ''
  const project = get('project') || get('project_id')
  const target = get('target') || get('target_id')
  const status = get('status')
  const active = FILTER_KEYS.filter((k) => get(k) || (k === 'project' && get('project_id')) || (k === 'target' && get('target_id'))).length
  const [open, setOpen] = useState(active > 0)
  const [sel, setSel] = useState<Deployment | null>(null)

  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params)
    next.delete('project_id')
    next.delete('target_id')
    for (const [k, v] of Object.entries({ project, target, ...patch })) v ? next.set(k, v) : next.delete(k)
    setParams(next, { replace: true })
  }

  const projects = useQuery({ queryKey: ['projects'], queryFn: () => api.get<Project[]>('/projects') })
  const targets = useQuery({
    queryKey: ['projects', project, 'targets'],
    queryFn: () => api.get<Target[]>(`/projects/${project}/targets`),
    enabled: !!project,
  })

  const filters = {
    project_id: project,
    target_id: target,
    status,
    from: get('from') ? new Date(get('from')).toISOString() : '',
    to: get('to') ? new Date(get('to') + 'T23:59:59').toISOString() : '',
    created_by: get('created_by'),
  }
  const q = useQuery({
    queryKey: ['deployments', filters],
    queryFn: () => {
      const sp = new URLSearchParams()
      for (const [k, v] of Object.entries(filters)) if (v) sp.set(k, v)
      sp.set('limit', '200')
      return api.get<Deployment[] | null>(`/deployments?${sp}`)
    },
    refetchInterval: (query) =>
      query.state.data?.some((d) => d.status === 'pending' || d.status === 'applying') ? 5000 : false,
  })

  const [search, setSearch] = useState('')
  const needle = search.trim().toLowerCase()
  const [env, setEnv] = useState('')
  const [hazOnly, setHazOnly] = useState(false)
  const envs = [...new Set((q.data ?? []).map((d) => d.environment).filter(Boolean))]
  const rows = (q.data ?? []).filter(
    (d) =>
      (!needle || [`#${d.plan_id}`, String(d.plan_id), d.to, d.commit, d.profile].some((s) => s?.toLowerCase().includes(needle))) &&
      (!env || d.environment === env) &&
      (!hazOnly || !!d.hazards?.length),
  )
  const last30 = () => set({ from: new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10), to: '' })
  const stop = (e: React.MouseEvent) => e.stopPropagation()

  return (
    <>
      <PageHeader
        title="Deployments"
        description="Every apply across all projects and targets. Newest first."
        actions={
          <>
            <Button variant="outline" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
              <Funnel />
              Filter
              {active > 0 && <span className="bg-brand-muted text-brand ml-0.5 rounded-full px-1.5 text-[11px] font-medium">{active}</span>}
            </Button>
            <Button variant="outline" onClick={() => exportCsv(rows)} disabled={rows.length === 0}>
              <Download />
              Export CSV
            </Button>
          </>
        }
      />

      {open && (
        <div className="bg-card mb-4 flex flex-wrap items-center gap-2 rounded-lg border p-3">
          <div className="relative">
            <Search className="text-muted-foreground absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
            <Input
              className="w-48 pl-8"
              placeholder="Run, plan or version…"
              aria-label="Search runs"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <Pick
            value={project}
            label="Project"
            onChange={(v) => set({ project: v, target: '' })}
            placeholder="All projects"
            items={(projects.data ?? []).map((p) => ({ value: String(p.id), label: p.name }))}
          />
          <Pick
            value={target}
            label="Target"
            onChange={(v) => set({ target: v })}
            placeholder="All targets"
            disabled={!project}
            items={(targets.data ?? []).map((t) => ({ value: String(t.id), label: t.name }))}
          />
          <Pick
            value={status}
            label="Status"
            onChange={(v) => set({ status: v })}
            placeholder="All statuses"
            items={STATUSES.map((s) => ({ value: s, label: s.replace('_', ' ') }))}
          />
          <Pick value={env} label="Environment" onChange={setEnv} placeholder="All environments" items={envs.map((e) => ({ value: e, label: e }))} />
          <Button variant="outline" onClick={last30}>Last 30 days</Button>
          <Input type="date" className="w-36" aria-label="From" value={get('from')} onChange={(e) => set({ from: e.target.value })} />
          <Input type="date" className="w-36" aria-label="To" value={get('to')} onChange={(e) => set({ to: e.target.value })} />
          <Input
            className="w-40"
            placeholder="Created by (email)"
            aria-label="Created by"
            value={get('created_by')}
            onChange={(e) => set({ created_by: e.target.value })}
          />
          <label className="text-muted-foreground flex items-center gap-2 text-sm">
            <Switch checked={hazOnly} onCheckedChange={setHazOnly} aria-label="Hazards only" />
            Hazards only
          </label>
          {(active > 0 || env || hazOnly) && (
            <Button
              variant="ghost"
              onClick={() => {
                setEnv('')
                setHazOnly(false)
                setParams(new URLSearchParams(), { replace: true })
              }}
            >
              <X />
              Clear
            </Button>
          )}
        </div>
      )}

      <QueryError error={q.error} />

      {q.isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        !q.error && <EmptyState title="No deployments" text="No deployments match these filters." />
      ) : (
        <>
          <div className="overflow-hidden rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Run</TableHead>
                <TableHead>Project</TableHead>
                <TableHead>Target</TableHead>
                <TableHead>To</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Started</TableHead>
                <TableHead>Approvers</TableHead>
                <TableHead>Created by</TableHead>
                <TableHead>Hazards</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((d) => (
                <TableRow key={d.plan_id} className="cursor-pointer" onClick={() => setSel(d)}>
                  <TableCell>
                    <Link to={`/plans/${d.plan_id}`} onClick={stop} className="font-medium hover:underline">
                      #{d.plan_id}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <Link to={`/projects/${d.project_id}`} onClick={stop} className="hover:underline">
                      {d.project_name}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <Link to={`/targets/${d.target_id}`} onClick={stop} className="font-mono text-xs hover:underline">
                        {d.target_name}
                      </Link>
                      <Badge variant="outline">{d.environment}</Badge>
                    </div>
                  </TableCell>
                  <TableCell className="font-mono text-xs">{looksLikeSha(d.to) ? shortHash(d.to) : d.to || '—'}</TableCell>
                  <TableCell>
                    <div className="flex flex-col items-start gap-1">
                      <StatusBadge status={d.status} />
                      {d.error && (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span
                              tabIndex={0}
                              className="text-destructive focus-visible:ring-ring/50 block max-w-56 truncate rounded-sm text-xs outline-none focus-visible:ring-2"
                            >{d.error}</span>
                          </TooltipTrigger>
                          <TooltipContent className="max-w-md">{d.error}</TooltipContent>
                        </Tooltip>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="text-muted-foreground text-xs">{fmtTime(d.created_at)}</TableCell>
                  <TableCell className="text-xs">{d.approved_by ?? <span className="text-muted-foreground">not required</span>}</TableCell>
                  <TableCell className="text-xs">{d.created_by}</TableCell>
                  <TableCell>
                    {d.hazards?.length ? (
                      <div className="flex items-center gap-1.5">
                        <Badge variant={d.hazards[0] === 'DELETES_DATA' ? 'destructive' : 'outline'}>{d.hazards[0]}</Badge>
                        {d.hazards.length > 1 && <span className="text-muted-foreground text-xs">+{d.hazards.length - 1}</span>}
                      </div>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          </div>
          <p className="text-muted-foreground mt-3 text-xs">Showing {rows.length} most recent (max 200).</p>
        </>
      )}

      <RunDetail d={sel} onClose={() => setSel(null)} />
    </>
  )
}
