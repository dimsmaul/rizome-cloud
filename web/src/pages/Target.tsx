import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Loader2, Plus, RefreshCw } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { EngineErrors, QueryError, shortHash } from '@/components/shared'
import { PageHeader } from '@/components/rz/PageHeader'
import { StatCard } from '@/components/rz/StatCard'
import { StatusBadge } from '@/components/rz/StatusBadge'
import { api, errorMessage, queryClient } from '@/lib/api'
import { useCan, useMe } from '@/lib/auth'
import type { Plan, ProjectDetail, Target } from '@/lib/types'
import { TargetFormDialog } from '@/pages/project/TargetDialogs'

function NewPlanDialog({
  targetId,
  targetName,
  versions,
  open,
  onOpenChange,
}: {
  targetId: number
  targetName?: string
  versions: string[]
  open: boolean
  onOpenChange: (o: boolean) => void
}) {
  const navigate = useNavigate()
  const [to, setTo] = useState('')
  const create = useMutation({
    mutationFn: () => api.post<Plan>(`/targets/${targetId}/plans`, { to: to.trim() }),
    onSuccess: (p) => {
      queryClient.invalidateQueries({ queryKey: ['plans', targetId] })
      onOpenChange(false)
      navigate(`/plans/${p.id}`)
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            create.mutate()
          }}
        >
          <DialogHeader>
            <DialogTitle>New plan{targetName ? ` for ${targetName}` : ''}</DialogTitle>
            <DialogDescription>
              Plans are stored and immutable. Nothing runs until the plan is approved and applied. Leave empty for the branch head, or enter a version (clinic-basic/2.4.0), git ref or commit.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="plan-to">Plan to</Label>
            <Input id="plan-to" value={to} onChange={(e) => setTo(e.target.value)} placeholder="branch head" autoFocus />
            {versions.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {versions.map((v) => (
                  <Button key={v} type="button" variant="outline" size="xs" onClick={() => setTo(v)}>
                    {v}
                  </Button>
                ))}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button type="submit" disabled={create.isPending}>
              {create.isPending && <Loader2 className="animate-spin" />}
              Create plan
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export default function TargetPage() {
  const id = Number(useParams().id)
  const canPlan = useCan('operator', 'admin')
  const me = useMe().data
  const [dialog, setDialog] = useState(false)

  const target = useQuery({ queryKey: ['target', id], queryFn: () => api.get<Target>(`/targets/${id}`) })
  const t = target.data
  const project = useQuery({
    queryKey: ['project', t?.project_id],
    queryFn: () => api.get<ProjectDetail>(`/projects/${t!.project_id}`),
    enabled: !!t,
  })
  const plans = useQuery({
    queryKey: ['plans', id],
    queryFn: () => api.get<Plan[]>(`/targets/${id}/plans`),
    refetchInterval: (q) => (q.state.data?.some((p) => p.status === 'pending' || p.status === 'applying') ? 2000 : false),
  })
  const [editing, setEditing] = useState(false)
  const fail = (msg: string, retry: () => void) =>
    toast.error(`Connection to ${t?.name ?? 'target'} failed`, {
      closeButton: true,
      description: msg,
      duration: Infinity,
      action: { label: 'Retry', onClick: retry },
      cancel: { label: 'Edit target', onClick: () => setEditing(true) },
    })
  const refresh = useMutation({
    mutationFn: () => api.post<Target>(`/targets/${id}/refresh`),
    onSuccess: (d) => {
      queryClient.setQueryData(['target', id], d)
      if (d.status?.error) fail(d.status.error, () => refresh.mutate())
      else toast.success('Connection OK', { description: d.status?.current?.version ? `Recorded version ${d.status.current.version}` : undefined })
    },
    onError: (e) => fail(errorMessage(e), () => refresh.mutate()),
  })

  if (target.isError) return <QueryError error={target.error} />
  if (!t) return <Skeleton className="h-64 w-full" />

  const s = t.status
  const drift = s?.drift ?? []
  const pending = s?.pending ?? []
  const la = t.last_apply
  const notApplier = me?.role === 'operator' && t.appliers && !t.appliers.some((a) => a.id === me.id)

  return (
    <div className="space-y-6">
      <PageHeader
        className="mb-0"
        title={t.name}
        badges={
          <>
            <Badge variant="secondary">{t.environment}</Badge>
            {t.trusted && <Badge variant="outline">trusted</Badge>}
          </>
        }
        description={
          <span className="flex flex-wrap items-center gap-2">
            profile <span className="font-mono">{t.profile || '—'}</span>
            {t.require_approval && <Badge variant="outline">require approval</Badge>}
            {t.allow_force && <Badge variant="outline">allow force</Badge>}
          </span>
        }
        actions={
          <>
            {canPlan && (
              <Button variant="outline" onClick={() => refresh.mutate()} disabled={refresh.isPending}>
                {refresh.isPending ? <Loader2 className="animate-spin" /> : <RefreshCw />}
                Refresh
              </Button>
            )}
            {me?.role === 'admin' && (
              <Button variant="outline" onClick={() => setEditing(true)}>
                Edit
              </Button>
            )}
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard
          label="Recorded version"
          mono
          value={s?.current?.version ?? '—'}
          hint={s ? undefined : 'Not checked yet'}
        />
        <StatCard label="Snapshot" mono value={shortHash(s?.current?.snapshot)} hint={s ? `${s.nodes_recorded} nodes` : undefined} />
        <StatCard
          label="Drift"
          mono
          value={`${drift.length} items`}
          valueClassName={drift.length ? 'text-destructive' : ''}
          hint={t.drift_interval_secs ? `every ${Math.max(1, Math.round(t.drift_interval_secs / 60))} min` : undefined}
        />
        <StatCard
          label="Pending"
          mono
          value={`${pending.length} nodes`}
          valueClassName={pending.length ? 'text-warning' : ''}
          hint={pending.length ? undefined : 'up to date'}
        />
        <StatCard
          label="Last apply"
          mono
          value={
            la ? (
              <Link to={`/plans/${la.plan_id}`} className="hover:underline">
                #{la.plan_id}
              </Link>
            ) : (
              '—'
            )
          }
          hint={la ? <StatusBadge status={la.applied ? 'applied' : 'failed'} /> : undefined}
        />
      </div>
      {s?.error && (
        <Alert variant="destructive">
          <AlertTitle>Target error</AlertTitle>
          <AlertDescription>{s.error}</AlertDescription>
        </Alert>
      )}
      {s && <EngineErrors errors={s.errors} />}
      {t.appliers && (
        <p className="text-muted-foreground text-xs">
          Can apply: {t.appliers.length ? t.appliers.map((a) => a.email).join(', ') + ', ' : ''}admins always
        </p>
      )}
      {notApplier && <p className="text-muted-foreground text-xs">You are not on this target's appliers list: you can view plans but not create or apply them.</p>}

      <div className="grid gap-6 lg:grid-cols-2">
      <section className="space-y-3">
        <div className="flex h-7 items-center gap-2 text-sm font-semibold">
          Drift
          {drift.length > 0 && <Badge variant="destructive">{drift.length}</Badge>}
        </div>
      <Card>
        <CardContent>
          {drift.length === 0 ? (
            <p className="text-muted-foreground text-sm">No drift</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Node</TableHead>
                  <TableHead>Stored live hash</TableHead>
                  <TableHead>Live hash</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {drift.map((d) => (
                  <TableRow key={d.node} className="text-destructive">
                    <TableCell className="font-mono text-xs">{d.node}</TableCell>
                    <TableCell className="font-mono text-xs">{shortHash(d.stored_live_hash)}</TableCell>
                    <TableCell className="font-mono text-xs">{shortHash(d.live_hash)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
      </section>

      <section className="space-y-3">
        <div className="flex h-7 items-center gap-2 text-sm font-semibold">
          Pending nodes
          {pending.length > 0 && <Badge variant="secondary">{pending.length}</Badge>}
        </div>
      <Card>
        <CardContent>
          {pending.length === 0 ? (
            <p className="text-muted-foreground text-sm">Up to date</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Node</TableHead>
                  <TableHead>Change</TableHead>
                  <TableHead>Op</TableHead>
                  <TableHead>Base → New</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pending.map((c) => (
                  <TableRow key={c.node}>
                    <TableCell className="font-mono text-xs">{c.node}</TableCell>
                    <TableCell>{c.change}</TableCell>
                    <TableCell>{c.op}</TableCell>
                    <TableCell className="font-mono text-xs">
                      {shortHash(c.base)} → {shortHash(c.new)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
      </section>
      </div>

      <section className="space-y-3">
        <div className="flex h-7 items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold">
            Plans
            {plans.data && <Badge variant="secondary">{plans.data.length}</Badge>}
          </div>
          {canPlan && !notApplier && (
            <Button size="sm" onClick={() => setDialog(true)}>
              <Plus />
              New plan
            </Button>
          )}
        </div>
        <div className="overflow-hidden rounded-lg border">
          {plans.isError ? (
            <QueryError error={plans.error} />
          ) : !plans.data ? (
            <Skeleton className="h-24 w-full" />
          ) : plans.data.length === 0 ? (
            <p className="text-muted-foreground text-sm">No plans yet</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>ID</TableHead>
                  <TableHead>To</TableHead>
                  <TableHead>Commit</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Hazards</TableHead>
                  <TableHead>Created by</TableHead>
                  <TableHead>Created at</TableHead>
                  <TableHead>Approved by</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {plans.data.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell>
                      <Link to={`/plans/${p.id}`} className="underline">
                        #{p.id}
                      </Link>
                    </TableCell>
                    <TableCell className="font-mono text-xs">{p.to ? (p.to.length > 24 ? shortHash(p.to) : p.to) : 'branch head'}</TableCell>
                    <TableCell className="font-mono text-xs">{shortHash(p.commit)}</TableCell>
                    <TableCell>
                      <StatusBadge status={p.status} />
                    </TableCell>
                    <TableCell>
                      {(() => {
                        const hz = p.approved_hazards?.length ? p.approved_hazards : [...new Set((p.result?.plan?.hazards ?? []).map((h) => h.type))]
                        return hz.length ? (
                          <span className="flex flex-wrap gap-1">
                            {hz.map((h) => (
                              <Badge key={h} variant={h === 'DELETES_DATA' ? 'destructive' : 'outline'} className="font-mono">
                                {h}
                              </Badge>
                            ))}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">none</span>
                        )
                      })()}
                    </TableCell>
                    <TableCell className="max-w-36 truncate" title={p.created_by}>
                      {p.created_by}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {new Date(p.created_at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    </TableCell>
                    <TableCell className="max-w-36 truncate" title={p.approved_by ?? undefined}>
                      {p.approved_by ?? '—'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
      </section>

      {editing && (
        <TargetFormDialog
          projectId={t.project_id}
          profiles={project.data?.profiles ?? []}
          target={t}
          onClose={() => {
            setEditing(false)
            queryClient.invalidateQueries({ queryKey: ['target', id] })
          }}
        />
      )}

      {canPlan && (
        <NewPlanDialog targetId={id} targetName={t.name}versions={project.data?.versions ?? []} open={dialog} onOpenChange={setDialog} />
      )}
    </div>
  )
}
