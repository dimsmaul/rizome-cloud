import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Check, ChevronRight, Copy, Download, FileText, Loader2, Play, ShieldCheck, X } from 'lucide-react'
import { toast } from 'sonner'
import { api, errorMessage } from '@/lib/api'
import { useCan, useMe } from '@/lib/auth'
import type { Plan, ProjectDetail, Target } from '@/lib/types'
import { EngineErrors, QueryError, fmtTime, shortHash } from '@/components/shared'
import { PageHeader } from '@/components/rz/PageHeader'
import { StatusBadge } from '@/components/rz/StatusBadge'
import { CodeBlock } from '@/components/rz/CodeBlock'
import { KindChip } from '@/components/rz/KindChip'
import { SectionCard } from '@/components/rz/SectionCard'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'

const opTone = (op: string) =>
  /^(create|add)/.test(op)
    ? 'bg-success-muted text-success'
    : /^(drop|remov|delet)/.test(op)
      ? 'bg-destructive-muted text-destructive'
      : /^replace/.test(op)
        ? 'bg-info-muted text-info'
        : /^alter/.test(op)
          ? 'bg-warning-muted text-warning'
          : 'bg-muted text-muted-foreground'

function OpChip({ op }: { op: string }) {
  return <span className={`inline-flex h-5 items-center rounded-md px-1.5 font-mono text-[11px] ${opTone(op)}`}>{op}</span>
}

function HazChip({ type }: { type: string }) {
  return (
    <span
      className={`inline-flex h-5 items-center rounded-md px-1.5 font-mono text-[11px] ${
        type === 'DELETES_DATA' ? 'bg-destructive-muted text-destructive' : 'bg-warning-muted text-warning'
      }`}
    >
      {type}
    </span>
  )
}

const Chip = ({ children }: { children: React.ReactNode }) => (
  <span className="bg-muted text-muted-foreground rounded-md px-1.5 text-xs font-medium">{children}</span>
)

function Section({ title, chip, action, children }: { title: string; chip?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <div className="flex min-h-7 items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          {title}
          {chip}
        </h2>
        {action}
      </div>
      {children}
    </section>
  )
}

const kindOf = (node: string) => node.split(':')[0]
const nn = (i: number) => String(i + 1).padStart(2, '0')

function RunLog({ log, logRef }: { log: string; logRef: React.RefObject<HTMLDivElement | null> }) {
  return (
    <div ref={logRef} className="bg-code max-h-96 overflow-auto rounded-lg border p-3 font-mono text-xs">
      {log.split('\n').map((l, i) => {
        const m = l.match(/^(\[?\d{4}-\d\d-\d\d[T ][\d:.]+Z?\]?|\[?\d\d:\d\d:\d\d(?:\.\d+)?\]?)\s*(.*)$/)
        const bad = /error|failed/i.test(l)
        return (
          <div key={i} className={`flex gap-3 ${bad ? 'text-destructive' : ''}`}>
            {m && <span className="text-muted-foreground shrink-0">{m[1]}</span>}
            <span className="break-all whitespace-pre-wrap">{m ? m[2] : l}</span>
          </div>
        )
      })}
    </div>
  )
}

function StatusPipeline({ plan, approvalRequired }: { plan: Plan; approvalRequired?: boolean }) {
  const status = plan.status
  const cur = { pending: 0, ready: 1, blocked: 1, failed: 1, approved: 2, applying: 3, apply_failed: 4, applied: 5 }[status] ?? 0
  const approvals = plan.approved_by ? '1 of 1 approvals' : approvalRequired === false ? 'not required' : '0 of 1 approvals'
  const steps = [
    { label: 'pending', sub: `built from ${shortHash(plan.commit)}` },
    { label: 'ready', sub: 'checks passed' },
    { label: 'approved', sub: approvals },
    { label: 'applying', sub: 'one run per target' },
    { label: 'applied', sub: 'outcome stored' },
  ]
  const isBlocked = status === 'blocked'
  const isFailed = status === 'failed' || status === 'apply_failed'
  return (
    <div className="flex items-center gap-3 rounded-lg border p-3 text-sm">
      <div className="flex min-w-0 flex-1 items-start">
        {steps.map((s, i) => {
          const done = i < cur
          const now = i === cur
          return (
            <div key={s.label} className="flex flex-1 items-start gap-2 last:flex-none">
              <span
                className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border-2 ${
                  done ? 'bg-brand border-brand text-brand-foreground' : now ? 'border-brand' : 'border-border'
                }`}
              >
                {done ? <Check className="size-3" /> : now ? status === 'applying' ? <Loader2 className="text-brand size-3 animate-spin" /> : <span className="bg-brand size-2 rounded-full" /> : null}
              </span>
              <div className="min-w-0">
                <div className={done || now ? 'font-medium' : 'text-muted-foreground'}>{s.label}</div>
                <div className="text-muted-foreground max-w-36 truncate text-xs" title={s.sub}>
                  {s.sub}
                </div>
              </div>
              {i < steps.length - 1 && <span className={`mt-2.5 h-px min-w-3 flex-1 ${i < cur - 1 || (i < cur && cur === 5) ? 'bg-brand' : 'bg-border'}`} />}
            </div>
          )
        })}
      </div>
      <div className="flex shrink-0 items-center gap-2 border-l pl-3">
        <span className="text-muted-foreground text-xs">other outcomes</span>
        <span className={`inline-flex h-5 items-center gap-1.5 rounded-md px-1.5 text-[11px] font-medium ${isBlocked ? 'bg-muted text-foreground ring-1 ring-border' : 'bg-muted text-muted-foreground'}`}>
          <span className="bg-muted-foreground size-1.5 rounded-full" />
          blocked
        </span>
        <span className={`inline-flex h-5 items-center gap-1.5 rounded-md px-1.5 text-[11px] font-medium ${isFailed ? 'bg-destructive-muted text-destructive ring-1 ring-destructive' : 'bg-destructive-muted text-destructive'}`}>
          <span className="bg-destructive size-1.5 rounded-full" />
          failed
        </span>
      </div>
    </div>
  )
}

export default function PlanPage() {
  const id = Number(useParams().id)
  const qc = useQueryClient()
  const me = useMe().data
  const canWrite = useCan('operator', 'admin')
  const [checked, setChecked] = useState<Record<number, boolean>>({})
  const [confirm, setConfirm] = useState('')
  const [applyOpen, setApplyOpen] = useState(false)
  const logRef = useRef<HTMLDivElement>(null)

  const planQ = useQuery({
    queryKey: ['plan', id],
    queryFn: () => api.get<Plan>(`/plans/${id}`),
    refetchInterval: (q) => (q.state.data?.status === 'pending' || q.state.data?.status === 'applying' ? 2000 : false),
  })
  const plan = planQ.data
  const targetQ = useQuery({
    queryKey: ['target', plan?.target_id],
    queryFn: () => api.get<Target>(`/targets/${plan!.target_id}`),
    enabled: !!plan,
  })
  const target = targetQ.data
  const project = useQuery({
    queryKey: ['project', target?.project_id],
    queryFn: () => api.get<ProjectDetail>(`/projects/${target!.project_id}`),
    enabled: !!target,
  }).data

  useEffect(() => {
    if (plan?.status === 'applying' && logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight
  }, [plan?.log, plan?.status])

  const done = (p: Plan) => {
    qc.setQueryData(['plan', id], p)
    qc.invalidateQueries({ queryKey: ['plans', p.target_id] })
    qc.invalidateQueries({ queryKey: ['target', p.target_id] })
  }
  const hazards = plan?.result?.plan?.hazards ?? []
  const hasDelete = hazards.some((h) => h.type === 'DELETES_DATA')
  const approve = useMutation({
    mutationFn: () =>
      api.post<Plan>(`/plans/${id}/approve`, {
        hazards: [...new Set(hazards.map((h) => h.type))],
        confirm_target: hasDelete ? confirm : undefined,
      }),
    onSuccess: (p) => {
      done(p)
      toast.success('Plan approved')
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const apply = useMutation({
    mutationFn: () => api.post<Plan>(`/plans/${id}/apply`),
    onSuccess: (p) => {
      done(p)
      toast.success('Applying…')
    },
    onError: (e) => toast.error(errorMessage(e)),
    onSettled: () => setApplyOpen(false),
  })

  if (planQ.isLoading) return <Skeleton className="h-64 w-full" />
  if (!plan) return <QueryError error={planQ.error} />

  const r = plan.result
  const steps = r?.plan?.steps ?? []
  const changes = r?.changes ?? []
  const reqs = r?.requirements ?? []
  const cost = r?.plan?.cost
  const targetName = target?.name ?? plan.target_name
  const creatorBlocked = !!target?.require_approval && me?.email === plan.created_by
  const allChecked = hazards.every((_, i) => checked[i])
  const confirmOk = !hasDelete || confirm === targetName
  const canApprove = canWrite && plan.status === 'ready' && allChecked && confirmOk && !creatorBlocked
  // Until the target loads we don't know its appliers: keep Apply disabled for non-admins.
  const mayApply = me?.role === 'admin' || (!!target && (!target.appliers || target.appliers.some((a) => a.email === me?.email)))
  const pastApproval = plan.status === 'approved' || plan.status === 'applying' || plan.status === 'applied' || plan.status === 'apply_failed'
  const approvedCount = hazards.filter((_, i) => checked[i]).length
  const fromTo =
    r?.current?.version || r?.desired?.version
      ? `${r?.current?.version ?? '—'} → ${r?.desired?.version ?? '—'}`
      : `→ ${plan.to ? (plan.to.length > 24 ? shortHash(plan.to) : plan.to) : 'branch head'}`
  const hazardsOf = (node?: string) => (node ? (steps.find((s) => s.node === node)?.hazards ?? []) : [])
  const stepNo = (type: string) => {
    const i = steps.findIndex((s) => (s.hazards ?? []).includes(type))
    return i >= 0 ? i + 1 : null
  }
  const lineCount = steps.reduce((n, s) => n + (s.statements ?? []).join(';\n\n').split('\n').length, 0)
  const copySql = () => r && navigator.clipboard.writeText(r.sql).then(() => toast.success('SQL copied'), () => toast.error('Copy failed'))
  const downloadSql = () => {
    if (!r) return
    const url = URL.createObjectURL(new Blob([r.sql], { type: 'text/plain' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `plan-${plan.id}.sql`
    a.click()
    URL.revokeObjectURL(url)
  }
  const initials = (e: string) => e.slice(0, 2).toUpperCase()
  const Person = ({ email, line, chip }: { email: string; line: string; chip?: React.ReactNode }) => (
    <div className="flex items-center gap-2.5">
      <Avatar className="size-7">
        <AvatarFallback className="text-[10px]">{initials(email)}</AvatarFallback>
      </Avatar>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm" title={email}>
          {email}
        </div>
        <div className="text-muted-foreground text-xs">{line}</div>
      </div>
      {chip}
    </div>
  )

  return (
    <div className="space-y-4">
      <PageHeader
        className="mb-0"
        icon={<FileText />}
        title={`Plan #${plan.id}`}
        badges={
          <>
            <StatusBadge status={plan.status} label={plan.status === 'ready' ? 'ready · awaiting approval' : undefined} />
            {target?.environment && <Badge variant="secondary">{target.environment}</Badge>}
          </>
        }
        description={
          <div>
            {project?.name ?? 'project'} → {targetName} · {fromTo} · commit <span className="font-mono">{shortHash(plan.commit)}</span>
          </div>
        }
        actions={
          r ? (
            <Button variant="outline" onClick={downloadSql}>
              <Download />
              Download SQL
            </Button>
          ) : undefined
        }
      />

      <StatusPipeline plan={plan} approvalRequired={target?.require_approval} />

      {plan.status === 'failed' && <EngineErrors errors={plan.errors} title="Plan failed" />}
      {plan.status === 'blocked' && <EngineErrors errors={r?.errors?.length ? r.errors : plan.errors} title="Blocked — cannot be approved" />}
      {(plan.status === 'failed' || plan.status === 'blocked') && (
        <Button asChild variant="outline" size="sm">
          <Link to={`/targets/${plan.target_id}`}>Re-plan from current state</Link>
        </Button>
      )}
      {plan.status === 'applying' && (
        <div className="flex items-center gap-2 text-sm">
          <Loader2 className="text-brand size-4 animate-spin" />
          Applying… the run log updates live.
        </div>
      )}
      {plan.status === 'apply_failed' && <EngineErrors errors={plan.apply_result?.errors} title="Apply failed" />}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-6">
          {changes.length > 0 && (
            <Section title="Changes" chip={<Chip>{changes.length}</Chip>}>
              <div className="overflow-hidden rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-10">#</TableHead>
                      <TableHead>Op</TableHead>
                      <TableHead>Node</TableHead>
                      <TableHead>Kind</TableHead>
                      <TableHead>Hazard</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {changes.map((c, i) => {
                      const hz = hazardsOf(c.node)
                      return (
                        <TableRow key={c.node}>
                          <TableCell className="text-muted-foreground font-mono text-xs">{nn(i)}</TableCell>
                          <TableCell>
                            <OpChip op={c.op} />
                          </TableCell>
                          <TableCell className="font-mono text-xs">{c.node}</TableCell>
                          <TableCell>
                            <KindChip kind={kindOf(c.node)} />
                          </TableCell>
                          <TableCell>
                            {hz.length ? (
                              <span className="flex flex-wrap gap-1">
                                {hz.map((h) => (
                                  <HazChip key={h} type={h} />
                                ))}
                              </span>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </div>
            </Section>
          )}

          {pastApproval ? (
            <Section title="Hazards" chip={<Chip>{(plan.approved_hazards ?? []).length} approved</Chip>}>
              <div className="flex flex-wrap gap-2">
                {(plan.approved_hazards ?? []).length ? (
                  plan.approved_hazards!.map((h) => <HazChip key={h} type={h} />)
                ) : (
                  <span className="text-muted-foreground text-sm">none</span>
                )}
              </div>
            </Section>
          ) : (
            plan.status === 'ready' && (
              <Section
                title="Hazards"
                chip={hazards.length ? <Chip>{approvedCount} of {hazards.length} approved</Chip> : undefined}
                action={hazards.length ? <span className="text-muted-foreground text-xs">Approve each one. Same as --allow-hazards.</span> : undefined}
              >
                <div className="space-y-3">
                  {hazards.length === 0 && <p className="text-muted-foreground text-sm">No hazards.</p>}
                  {hazards.map((h, i) => {
                    const bad = h.type === 'DELETES_DATA'
                    const sn = stepNo(h.type)
                    return (
                      <div key={i} className={`rounded-lg border p-3 ${bad ? 'border-destructive bg-destructive-muted' : ''}`}>
                        <div className="flex items-start gap-3">
                          <Checkbox
                            id={`hz-${i}`}
                            className="mt-0.5"
                            checked={!!checked[i]}
                            disabled={!canWrite}
                            onCheckedChange={(v) => setChecked((c) => ({ ...c, [i]: v === true }))}
                          />
                          <Label htmlFor={`hz-${i}`} className="flex flex-1 flex-wrap items-center gap-x-3 gap-y-1 text-sm font-normal">
                            <span className="flex items-center gap-1">
                              {bad && <AlertTriangle className="text-destructive size-3.5" />}
                              <HazChip type={h.type} />
                            </span>
                            <span className={bad ? 'text-destructive' : 'text-muted-foreground'}>{h.message}</span>
                          </Label>
                          {sn && <span className="text-muted-foreground shrink-0 text-xs">step {sn}</span>}
                        </div>
                        {bad && canWrite && (
                          <div className="mt-3 space-y-1.5 pl-7">
                            <Label htmlFor="confirm" className="text-xs">
                              Type <span className="font-mono">{targetName}</span> to approve deleting this data
                            </Label>
                            <Input id="confirm" className="bg-background font-mono" value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder={targetName} />
                          </div>
                        )}
                      </div>
                    )
                  })}
                  {creatorBlocked && <p className="text-muted-foreground text-sm">This target requires approval by someone other than the plan creator.</p>}
                </div>
              </Section>
            )
          )}

          {r && (
            <Section
              title="SQL by step"
              chip={
                <Chip>
                  {steps.length} {steps.length === 1 ? 'step' : 'steps'} · {lineCount} {lineCount === 1 ? 'line' : 'lines'}
                </Chip>
              }
              action={
                <div className="flex gap-1">
                  <Button variant="ghost" size="sm" onClick={copySql}>
                    <Copy />
                    Copy all
                  </Button>
                  <Button variant="ghost" size="sm" onClick={downloadSql}>
                    <Download />
                    Download .sql
                  </Button>
                </div>
              }
            >
              {steps.length === 0 ? (
                <CodeBlock code={r.sql} />
              ) : (
                <div className="divide-y overflow-hidden rounded-lg border">
                  {steps.map((s, i) => {
                    const stmts = (s.statements ?? []).join(';\n\n')
                    const op = changes.find((c) => c.node === s.node)?.op
                    return (
                      <Collapsible key={i} className="group">
                        <CollapsibleTrigger className="hover:bg-muted/50 flex w-full items-center gap-2 px-3 py-2.5 text-left text-sm">
                          <ChevronRight className="text-muted-foreground size-4 shrink-0 transition-transform group-data-[state=open]:rotate-90" />
                          <span className="text-muted-foreground font-mono text-xs">{nn(i)}</span>
                          {op && <OpChip op={op} />}
                          <span className="min-w-0 flex-1 truncate font-mono text-[13px]">
                            {s.node ?? (s.online ? 'online step' : 'transactional step')}
                          </span>
                          {(s.hazards ?? []).map((h) => (
                            <HazChip key={h} type={h} />
                          ))}
                          <span className="text-muted-foreground shrink-0 text-xs">{stmts.split('\n').length} lines</span>
                        </CollapsibleTrigger>
                        <CollapsibleContent className="px-3 pb-3">
                          <CodeBlock code={stmts} />
                        </CollapsibleContent>
                      </Collapsible>
                    )
                  })}
                </div>
              )}
            </Section>
          )}

          <Section title="Run log" chip={plan.log ? (plan.status === 'applying' ? <Chip>live</Chip> : undefined) : <Chip>no runs yet</Chip>}>
            {plan.log ? (
              <RunLog log={plan.log} logRef={logRef} />
            ) : (
              <div className="text-muted-foreground flex items-center gap-2 rounded-lg border bg-muted/30 px-4 py-3 text-sm">
                <FileText className="size-4 shrink-0" />
                The log streams here once the plan is applied. One run per target at a time.
              </div>
            )}
          </Section>
        </div>

        <aside className="space-y-4">
          <SectionCard title="Approvals">
            <div className="space-y-3 text-sm">
              {target?.require_approval && (
                <div className="bg-warning-muted text-warning flex items-start gap-2 rounded-md p-3 text-[13px]">
                  <ShieldCheck className="mt-0.5 size-4 shrink-0" />
                  <span>
                    {targetName} needs a second person to approve. The creator can't approve their own plan.
                  </span>
                </div>
              )}
              <Person
                email={plan.created_by}
                line="created the plan"
                chip={target?.require_approval ? <Chip>creator · can't approve</Chip> : undefined}
              />
              {plan.approved_by ? (
                <Person
                  email={plan.approved_by}
                  line={`approved · ${fmtTime(plan.approved_at)}`}
                  chip={
                    <span className="bg-success-muted text-success inline-flex h-5 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium">
                      <Check className="size-3" />
                      approved
                    </span>
                  }
                />
              ) : (
                me &&
                me.email !== plan.created_by &&
                canWrite && (
                  <Person
                    email={me.email}
                    line={me.role}
                    chip={<span className="bg-success-muted text-success inline-flex h-5 items-center rounded-md px-1.5 text-[11px] font-medium">you · can approve</span>}
                  />
                )
              )}
              {plan.applied_at && <div className="text-muted-foreground text-xs">applied · {fmtTime(plan.applied_at)}</div>}
              {canWrite && plan.status === 'ready' && (
                <>
                  <Button className="w-full" disabled={!canApprove || approve.isPending} onClick={() => approve.mutate()}>
                    {approve.isPending ? <Loader2 className="animate-spin" /> : <ShieldCheck />}
                    Approve
                  </Button>
                  {hazards.length > 0 && (
                    <p className="text-muted-foreground text-center text-xs">
                      {approvedCount} of {hazards.length} hazards approved
                    </p>
                  )}
                </>
              )}
              {canWrite && plan.status === 'approved' && (
                <>
                  <Button
                    variant="brand"
                    className="w-full"
                    onClick={() => setApplyOpen(true)}
                    disabled={!mayApply}
                    title={mayApply ? undefined : 'not allowed to apply on this target'}
                  >
                    <Play />
                    Apply
                  </Button>
                  <p className="text-muted-foreground text-center text-xs">
                    {mayApply ? 'Apply runs only an approved plan and refuses if the bases changed.' : 'Not allowed to apply on this target.'}
                  </p>
                </>
              )}
            </div>
          </SectionCard>

          <SectionCard title="Summary">
            <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[13px]">
              {(
                [
                  ['Project', project ? <Link key="p" to={`/projects/${project.id}`} className="hover:underline">{project.name}</Link> : '—'],
                  ['Target', <Link key="t" to={`/targets/${plan.target_id}`} className="hover:underline">{plan.target_name}</Link>],
                  ['Profile', plan.profile || '—'],
                  ['From → to', fromTo],
                  ['Commit', shortHash(plan.commit)],
                  ['Bases', Object.keys(r?.bases ?? {}).length],
                  ['Created', `${plan.created_by} · ${fmtTime(plan.created_at)}`],
                  ['Changes', changes.length],
                  ['Steps', steps.length],
                  ['Hazards', hazards.length],
                ] as [string, React.ReactNode][]
              ).map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd className="text-right font-mono text-xs break-all">{v}</dd>
                </div>
              ))}
            </dl>
          </SectionCard>

          {cost != null && (
            <SectionCard title="Cost">
              {typeof cost === 'object' && !Array.isArray(cost) ? (
                <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 text-[13px]">
                  {Object.entries(cost).map(([k, v]) => (
                    <div key={k} className="contents">
                      <dt className="text-muted-foreground">{k}</dt>
                      <dd className="text-right font-mono text-xs">{typeof v === 'object' ? JSON.stringify(v) : String(v)}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <pre className="font-mono text-xs whitespace-pre-wrap">{typeof cost === 'string' ? cost : JSON.stringify(cost, null, 2)}</pre>
              )}
            </SectionCard>
          )}

          {reqs.length > 0 && (
            <SectionCard title="Requirements">
              <div className="space-y-3">
                {reqs.map((q, i) => (
                  <div key={i} className="text-[13px]">
                    <div className={`flex items-start gap-2 ${q.ok ? '' : 'text-warning'}`}>
                      {q.ok ? <Check className="text-success mt-0.5 size-4 shrink-0" /> : <X className="mt-0.5 size-4 shrink-0" />}
                      <span>
                        <span className="font-mono text-xs">{q.node}</span> {q.message}
                      </span>
                    </div>
                    <Collapsible className="ml-6">
                      <CollapsibleTrigger asChild>
                        <Button variant="link" size="sm" className="h-auto p-0 text-xs">
                          SQL
                        </Button>
                      </CollapsibleTrigger>
                      <CollapsibleContent>
                        <CodeBlock code={q.sql} />
                      </CollapsibleContent>
                    </Collapsible>
                  </div>
                ))}
              </div>
            </SectionCard>
          )}
        </aside>
      </div>

      <Dialog open={applyOpen} onOpenChange={setApplyOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Apply plan #{plan.id}?</DialogTitle>
            <DialogDescription>
              This runs the reviewed SQL against target <span className="font-mono font-semibold">{targetName}</span>.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setApplyOpen(false)}>
              Cancel
            </Button>
            <Button variant="brand" onClick={() => apply.mutate()} disabled={apply.isPending}>
              {apply.isPending && <Loader2 className="animate-spin" />}
              Apply to {targetName}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
