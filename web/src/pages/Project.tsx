import { lazy, Suspense, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { ArrowRight, Circle, CircleAlert, CircleCheck, Database, FileText, Folder, FolderGit2, GitBranch, GitCommitHorizontal, GitCompareArrows, Lock, MoreHorizontal, Plus, RefreshCw, ShieldCheck, Zap } from 'lucide-react'
import { api, errorMessage, queryClient } from '@/lib/api'
import { useCan } from '@/lib/auth'
import type { AuditEntry, Err, Project, ProjectDetail, Target } from '@/lib/types'
import { fmtTime, QueryError, shortHash } from '@/components/shared'
import { PageHeader } from '@/components/rz/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { AppliersDialog, DeleteTargetDialog, TargetFormDialog } from '@/pages/project/TargetDialogs'
import RegistryTab from '@/pages/project/RegistryTab'
// heavy (React Flow + elkjs, mermaid): load only when the tab opens
const LineageTab = lazy(() => import('@/pages/project/LineageTab'))
const ErdTab = lazy(() => import('@/pages/project/ErdTab'))
import CommitsTab from '@/pages/project/CommitsTab'
import NodesTab from '@/pages/project/NodesTab'

const ENV_TONE: Record<string, string> = { dev: 'bg-muted text-muted-foreground', staging: 'bg-info-muted text-info', prod: 'bg-warning-muted text-warning' }

/** "12 min ago" style, falling back to the date after a week. */
function ago(s: string | null | undefined): string {
  if (!s) return '—'
  const d = new Date(s).getTime()
  if (isNaN(d)) return s
  const m = Math.max(0, Math.round((Date.now() - d) / 60000))
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  if (m < 1440) return `${Math.round(m / 60)} h ago`
  if (m < 10080) return `${Math.round(m / 1440)} d ago`
  return fmtTime(s)
}

function actIcon(action: string): [typeof RefreshCw, string] {
  if (/drift|fail|error/.test(action)) return [GitCompareArrows, 'text-destructive']
  if (/done|applied/.test(action)) return [CircleCheck, 'text-success']
  if (/approve|approval/.test(action)) return [ShieldCheck, 'text-warning']
  if (/sync/.test(action)) return [RefreshCw, 'text-muted-foreground']
  return [Circle, 'text-muted-foreground']
}

type Dlg ={ kind: 'add' } | { kind: 'edit' | 'delete' | 'appliers'; t: Target } | null

function DeleteProjectDialog({ project, onClose }: { project: Project; onClose: () => void }) {
  const navigate = useNavigate()
  const del = useMutation({
    mutationFn: () => api.del(`/projects/${project.id}`),
    onSuccess: () => {
      toast.success(`Project ${project.name} deleted`)
      queryClient.invalidateQueries({ queryKey: ['projects'] })
      navigate('/projects')
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete project {project.name}?</DialogTitle>
          <DialogDescription>This removes the project, its targets and plans from Rizome Cloud. Databases are not touched.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="destructive" disabled={del.isPending} onClick={() => del.mutate()}>
            Delete
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Path changes re-sync server-side; commit-keyed caches may keep the same sha, so refetch them all. */
function usePatchPath(pid: number, onDone?: () => void) {
  return useMutation({
    mutationFn: (path: string) => api.patch<Project>(`/projects/${pid}`, { path }),
    onSuccess: (p) => {
      p.sync_error?.length ? toast.error('Folder saved, but the build has errors') : toast.success(p.path ? `Project folder set to ${p.path}` : 'Project folder detected')
      for (const k of ['project', 'nodes', 'commits', 'registry', 'graph', 'profile-resolution', 'targets']) queryClient.invalidateQueries({ queryKey: [k, pid] })
      queryClient.invalidateQueries({ queryKey: ['projects'] })
      queryClient.invalidateQueries({ queryKey: ['audit'] })
      onDone?.()
    },
  })
}

function ChangeFolderDialog({ project, onClose }: { project: Project; onClose: () => void }) {
  const [path, setPath] = useState(project.path ?? '')
  const patch = usePatchPath(project.id, onClose)
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Change project folder</DialogTitle>
          <DialogDescription>The folder in the repository that holds rizome.hcl.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-1.5"
          onSubmit={(e) => {
            e.preventDefault()
            patch.mutate(path.trim())
          }}
        >
          <Label htmlFor="pf-path">Project folder</Label>
          <Input id="pf-path" className="font-mono" value={path} onChange={(e) => setPath(e.target.value)} placeholder="auto-detect" autoFocus />
          <p className="text-muted-foreground text-xs">Leave empty to find rizome.hcl automatically.</p>
          {patch.error && (
            <p role="alert" className="text-destructive text-xs">
              {errorMessage(patch.error)}
            </p>
          )}
          <DialogFooter className="pt-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={patch.isPending}>
              {patch.isPending ? 'Saving…' : 'Save'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function CandidateList({ pid, candidates, admin }: { pid: number; candidates: string[]; admin: boolean }) {
  const patch = usePatchPath(pid)
  return (
    <div className="bg-card rounded-lg border p-4">
      <p className="mb-3 text-sm font-medium">This repository has several rizome projects. Choose one:</p>
      <ul className="divide-y rounded-md border">
        {candidates.map((c) => (
          <li key={c} className="flex items-center justify-between gap-3 px-3 py-2">
            <span className="inline-flex min-w-0 items-center gap-1.5 font-mono text-xs">
              <FolderGit2 className="text-muted-foreground size-3.5 shrink-0" />
              <span className="truncate">{c || '/'}</span>
            </span>
            {admin && (
              <Button size="sm" variant="outline" disabled={patch.isPending} onClick={() => patch.mutate(c, { onError: (e) => toast.error(errorMessage(e)) })}>
                Use this folder
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

export default function ProjectPage() {
  const { id } = useParams()
  const pid = Number(id)
  const admin = useCan('admin')
  const canSync = useCan('operator', 'admin')
  const [dlg, setDlg] = useState<Dlg>(null)
  const [delProject, setDelProject] = useState(false)
  const [folderDlg, setFolderDlg] = useState(false)
  const close = () => setDlg(null)
  const [search, setSearch] = useSearchParams()
  const tab = search.get('tab') ?? 'overview'

  const project = useQuery({ queryKey: ['project', pid], queryFn: () => api.get<ProjectDetail>(`/projects/${id}`) })
  const targets = useQuery({ queryKey: ['targets', pid], queryFn: () => api.get<Target[]>(`/projects/${id}/targets`) })

  const activity = useQuery({
    queryKey: ['audit', 'project', pid],
    queryFn: () => api.get<AuditEntry[]>(`/audit?project_id=${id}&limit=5`),
    retry: false,
  })

  // same keys + fetch as NodesTab / CommitsTab, so the tab bodies hit this cache
  const sha = project.data?.commit ?? ''
  const nodeCount = useQuery({
    queryKey: ['nodes', pid, sha],
    queryFn: () => api.get<unknown[]>(`/projects/${pid}/nodes`),
    staleTime: Infinity,
    enabled: !!project.data,
  })
  const commitCount = useQuery({
    queryKey: ['commits', pid, sha],
    queryFn: () => api.get<unknown[]>(`/projects/${pid}/commits`),
    staleTime: Infinity,
    enabled: !!project.data,
  })

  const sync = useMutation({
    mutationFn: () => api.post<Project>(`/projects/${id}/sync`),
    onSuccess: (p) => {
      p.sync_error?.length ? toast.error('Sync finished with errors') : toast.success('Synced')
      queryClient.invalidateQueries({ queryKey: ['project', pid] })
      queryClient.invalidateQueries({ queryKey: ['projects'] })
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const test = useMutation({
    mutationFn: (t: Target) => api.post<{ ok: boolean; server_major?: number; error?: string }>(`/targets/${t.id}/test`),
    onSuccess: (r, t) => (r.ok ? toast.success(`${t.name}: connected, Postgres ${r.server_major}`) : toast.error(`${t.name}: ${r.error ?? 'connection failed'}`)),
    onError: (e) => toast.error(errorMessage(e)),
  })

  if (project.error) return <QueryError error={project.error} />
  const p = project.data as (ProjectDetail & { commit_subject?: string | null }) | undefined
  if (!p) return <Skeleton className="h-40 w-full" />
  const commit = p.commit ?? '' // schema queries key on it: cached until the next sync

  const failed = !!p.sync_error?.length
  const candidates = (p.sync_error as (Err & { candidates?: string[] })[] | null)?.find((e) => e.code === 'MULTIPLE_PROJECTS')?.candidates
  const firstTarget = targets.data?.[0]

  return (
    <div className="space-y-0">
      <PageHeader
        className="mb-4"
        title={p.name}
        badges={
          <>
            {p.postgres && (
              <Badge variant="outline" className="font-mono">
                PG {p.postgres}
              </Badge>
            )}
            {!!p.drift_targets && (
              <Badge className="bg-destructive-muted text-destructive gap-1 border-transparent">
                <span className="bg-destructive size-1.5 rounded-full" />
                {p.drift_targets} drift
              </Badge>
            )}
          </>
        }
        actions={
          <>
            {canSync && (
              <Button variant="outline" disabled={sync.isPending} onClick={() => sync.mutate()}>
                <RefreshCw className={sync.isPending ? 'animate-spin' : ''} /> Sync now
              </Button>
            )}
            {canSync &&
              (failed || !firstTarget ? (
                <Button disabled>
                  <FileText /> New plan
                </Button>
              ) : (
                <Button asChild>
                  <Link to={`/targets/${firstTarget.id}`}>
                    <FileText /> New plan
                  </Link>
                </Button>
              ))}
            {admin && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="icon" aria-label="Project actions">
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => setFolderDlg(true)}>Change project folder…</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onSelect={() => setDelProject(true)}>
                    Delete
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </>
        }
      >
        <div className="text-muted-foreground mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
          <span className="inline-flex max-w-md items-center gap-1.5 font-mono text-xs">
            <FolderGit2 className="size-3.5 shrink-0" />
            <span className="truncate" title={p.repo_url}>{p.repo_url}</span>
          </span>
          {(p as { use_github?: boolean }).use_github && (
            <Badge variant="outline" className="rounded-md px-1.5 text-[11px] font-normal">via GitHub</Badge>
          )}
          {p.path && (
            <>
              <span>·</span>
              <span className="inline-flex max-w-xs items-center gap-1.5 font-mono text-xs" title="Project folder">
                <Folder className="size-3.5 shrink-0" />
                <span className="truncate">{p.path}</span>
              </span>
            </>
          )}
          <span>·</span>
          <span className="inline-flex items-center gap-1.5 font-mono text-xs">
            <GitBranch className="size-3.5" />
            {p.branch}
          </span>
          <span>·</span>
          <span className="inline-flex items-center gap-1.5">
            <GitCommitHorizontal className="size-3.5" />
            <span className="text-foreground font-mono text-xs">{shortHash(p.commit).slice(0, 7)}</span>
            {p.commit_subject && <span className="max-w-xs truncate">{p.commit_subject}</span>}
          </span>
          <span>·</span>
          <span title={fmtTime(p.synced_at)}>synced {ago(p.synced_at)}</span>
          {failed && (
            <>
              <span>·</span>
              <span className="text-destructive inline-flex items-center gap-1">
                <CircleAlert className="size-3.5" />
                Build failed · {p.sync_error!.length} error{p.sync_error!.length > 1 ? 's' : ''}
              </span>
            </>
          )}
        </div>
      </PageHeader>

      <Tabs value={tab} onValueChange={(t) => setSearch(t === 'overview' ? {} : { tab: t }, { replace: true })}>
        <TabsList variant="line" className="border-border h-auto w-full justify-start gap-6 border-b pb-2.5 [&>button]:flex-none [&>button]:px-0.5 [&>button]:after:bottom-[-11px]">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="registry">Registry</TabsTrigger>
          <TabsTrigger value="lineage">Lineage</TabsTrigger>
          <TabsTrigger value="erd">ERD</TabsTrigger>
          <TabsTrigger value="commits">
            Commits {commitCount.data && <span className="bg-muted text-muted-foreground rounded-md px-1.5 text-xs font-medium">{commitCount.data.length}</span>}
          </TabsTrigger>
          <TabsTrigger value="nodes">
            Nodes {nodeCount.data && <span className="bg-muted text-muted-foreground rounded-md px-1.5 text-xs font-medium">{nodeCount.data.length}</span>}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="registry" className="pt-4">
          <RegistryTab projectId={pid} commit={commit} />
        </TabsContent>
        <TabsContent value="lineage" className="pt-4">
          <Suspense fallback={<Skeleton className="h-[70vh] w-full" />}>
            <LineageTab projectId={pid} profiles={p.profiles ?? []} commit={commit} />
          </Suspense>
        </TabsContent>
        <TabsContent value="erd" className="pt-4">
          <Suspense fallback={<Skeleton className="h-[70vh] w-full" />}>
            <ErdTab projectId={pid} profiles={p.profiles ?? []} commit={commit} />
          </Suspense>
        </TabsContent>
        <TabsContent value="commits" className="pt-4">
          <CommitsTab projectId={pid} commit={commit} />
        </TabsContent>
        <TabsContent value="nodes" className="pt-4">
          <NodesTab projectId={pid} commit={commit} />
        </TabsContent>
        <TabsContent value="overview" className="space-y-6 pt-4">
      {!!p.sync_error?.length && (
        <>
          <div className="border-destructive/30 bg-destructive-muted flex items-center justify-between gap-4 rounded-lg border p-4">
            <div className="flex items-start gap-3">
              <CircleAlert className="text-destructive mt-0.5 size-4 shrink-0" />
              <div className="text-sm">
                <div className="text-destructive font-semibold">Commit {shortHash(p.commit).slice(0, 7)} does not build. Planning is off for this project.</div>
                <div>Targets keep their state. Push a fix and sync.</div>
              </div>
            </div>
            {canSync && (
              <Button variant="outline" size="sm" disabled={sync.isPending} onClick={() => sync.mutate()}>
                <RefreshCw className={sync.isPending ? 'animate-spin' : ''} /> Sync now
              </Button>
            )}
          </div>
          {candidates && <CandidateList pid={pid} candidates={candidates} admin={admin} />}
          <div>
            <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
              rizome errors <span className="bg-destructive-muted text-destructive rounded-md px-1.5 text-xs font-medium">{p.sync_error.length}</span>
            </h2>
            <div className="bg-card overflow-hidden rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Code</TableHead>
                    <TableHead>Location</TableHead>
                    <TableHead>Error</TableHead>
                    <TableHead>Fix</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {p.sync_error.map((e, i) => (
                    <TableRow key={i}>
                      <TableCell>
                        <Badge className="bg-destructive-muted text-destructive border-transparent font-mono">{e.code}</Badge>
                      </TableCell>
                      <TableCell className="font-mono text-xs whitespace-normal">
                        {e.pos?.file ? `${e.pos.file}${e.pos.line ? `:${e.pos.line}` : ''}` : (e.node ?? '—')}
                      </TableCell>
                      <TableCell className="whitespace-normal">{e.message}</TableCell>
                      <TableCell className="text-muted-foreground whitespace-normal">{e.fix ?? '—'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </div>
        </>
      )}

      <div>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            Targets {!!targets.data && <span className="bg-muted text-muted-foreground rounded-md px-1.5 text-xs font-medium">{targets.data.length}</span>}
            {!!p.sync_error?.length && <span className="text-muted-foreground text-xs font-normal">· shown from the last good build</span>}
          </h2>
          {admin && (
            <Button size="sm" variant="outline" onClick={() => setDlg({ kind: 'add' })}>
              <Plus /> Add target
            </Button>
          )}
        </div>
        {targets.error ? (
          <QueryError error={targets.error} />
        ) : !targets.data ? (
          <Skeleton className="h-32 w-full" />
        ) : !targets.data.length ? (
          <div className="text-muted-foreground rounded-lg border border-dashed p-8 text-center text-sm">No targets yet.</div>
        ) : (
          <div className="bg-card overflow-hidden rounded-lg border text-[13px] [&_td]:px-3 [&_td]:py-2.5 [&_th]:h-[34px] [&_th]:px-3">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Target</TableHead>
                  <TableHead>Env</TableHead>
                  <TableHead>Profile</TableHead>
                  <TableHead>Recorded version</TableHead>
                  <TableHead>Snapshot</TableHead>
                  <TableHead>Last apply</TableHead>
                  <TableHead>Drift</TableHead>
                  <TableHead>Pending</TableHead>
                  <TableHead>Last checked</TableHead>
                  <TableHead>Policy</TableHead>
                  <TableHead className="w-16" />
                  {admin && <TableHead className="w-10" />}
                </TableRow>
              </TableHeader>
              <TableBody>
                {targets.data.map((t) => {
                  const s = t.status
                  const drift = t.drift_count ?? s?.drift?.length ?? 0
                  const pending = t.pending_count ?? s?.pending?.length ?? 0
                  return (
                    <TableRow key={t.id} className="h-[51px]">
                      <TableCell>
                        <Link to={`/targets/${t.id}`} className="inline-flex items-center gap-2 font-semibold hover:underline">
                          <Database className="text-muted-foreground size-3.5" />
                          {t.name}
                        </Link>
                      </TableCell>
                      <TableCell>
                        <Badge variant="secondary" className={`h-5 rounded-md px-1.5 text-[11px] font-normal ${ENV_TONE[t.environment] ?? 'bg-success-muted text-success'}`}>
                          {t.environment}
                        </Badge>
                      </TableCell>
                      <TableCell className="font-mono text-xs">{t.profile || '—'}</TableCell>
                      <TableCell className="font-mono text-xs">{s?.current?.version ?? '—'}</TableCell>
                      <TableCell className="text-muted-foreground font-mono text-xs">{shortHash(s?.current?.snapshot)}</TableCell>
                      <TableCell>
                        {t.last_apply ? (
                          <Link to={`/plans/${t.last_apply.plan_id}`} className="block leading-tight hover:underline">
                            <span className="flex items-center gap-1.5">
                              {ago(t.last_apply.at)}
                              {!t.last_apply.applied && <Badge className="bg-destructive-muted text-destructive border-transparent">failed</Badge>}
                            </span>
                            {t.last_apply.by && <span className="text-muted-foreground text-xs">by {t.last_apply.by}</span>}
                          </Link>
                        ) : (
                          '—'
                        )}
                      </TableCell>
                      <TableCell>
                        {drift > 0 ? (
                          <Badge className="bg-destructive-muted text-destructive h-5 gap-1 rounded-md border-transparent px-1.5 text-[11px]">
                            <span className="bg-destructive size-1.5 rounded-full" />
                            {drift}
                          </Badge>
                        ) : (
                          <Badge variant="secondary" className="text-muted-foreground h-5 rounded-md px-1.5 text-[11px] font-normal">0</Badge>
                        )}
                      </TableCell>
                      <TableCell>
                        {pending > 0 ? (
                          <Badge className="bg-warning-muted text-warning h-5 rounded-md border-transparent px-1.5 text-[11px]">{pending}</Badge>
                        ) : (
                          <Badge variant="secondary" className="text-muted-foreground h-5 rounded-md px-1.5 text-[11px] font-normal">0</Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-muted-foreground text-[13px] font-normal">
                        {s ? ago(s.checked_at) : '—'}
                        {s?.error && <Badge variant="destructive" className="ml-1">error</Badge>}
                      </TableCell>
                      <TableCell>
                        <span className="flex items-center gap-1.5">
                          {t.require_approval && <ShieldCheck className="size-4" aria-label="approval required" />}
                          {t.allow_force && <Zap className="size-4" aria-label="force allowed" />}
                          {t.trusted && <Lock className="size-4" aria-label="trusted" />}
                        </span>
                      </TableCell>
                      <TableCell className="text-right">
                        <Button asChild variant="outline" size="sm">
                          <Link to={`/targets/${t.id}`}>Plan</Link>
                        </Button>
                      </TableCell>
                      {admin && (
                        <TableCell>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="icon" aria-label={`Actions for ${t.name}`}>
                                <MoreHorizontal />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem onSelect={() => setDlg({ kind: 'edit', t })}>Edit</DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => test.mutate(t)}>Test connection</DropdownMenuItem>
                              <DropdownMenuItem onSelect={() => setDlg({ kind: 'appliers', t })}>Appliers</DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem variant="destructive" onSelect={() => setDlg({ kind: 'delete', t })}>
                                Delete
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </TableCell>
                      )}
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="bg-card rounded-lg border p-4">
          <h2 className="mb-3 text-sm font-semibold">Project</h2>
          <dl className="space-y-2.5 text-[13px]">
            {(
              [
                ['Project folder', p.path],
                ['Postgres major', p.postgres ?? '—'],
                ['Profiles', p.profiles?.join(' · ') || '—'],
                ['Latest versions', p.versions?.join(' · ') || '—'],
                ['Created', fmtTime(p.created_at)],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4">
                <dt className="text-muted-foreground">{k}</dt>
                <dd className="truncate font-mono text-xs">{v}</dd>
              </div>
            ))}
          </dl>
        </div>
        {activity.data && (
          <div className="bg-card rounded-lg border p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold">Recent activity</h2>
              <Link to={`/audit?project_id=${pid}`} className="inline-flex items-center gap-1.5 text-[13px] font-medium hover:underline">
                Audit log <ArrowRight className="size-3.5" />
              </Link>
            </div>
            {activity.data.length ? (
              <ul className="space-y-2.5 text-[13px]">
                {activity.data.map((a) => {
                  const [Icon, tone] = actIcon(a.action)
                  return (
                    <li key={a.id} className="flex items-center justify-between gap-4">
                      <span className="flex min-w-0 items-center gap-2.5">
                        <Icon className={`size-4 shrink-0 ${tone}`} />
                        <span className="truncate">
                          {a.action.replace(/_/g, ' ')} {a.user_email && <span className="text-muted-foreground">· {a.user_email}</span>}
                        </span>
                      </span>
                      <span className="text-muted-foreground shrink-0" title={fmtTime(a.at)}>{ago(a.at)}</span>
                    </li>
                  )
                })}
              </ul>
            ) : (
              <p className="text-muted-foreground text-sm">No activity yet.</p>
            )}
          </div>
        )}
      </div>
        </TabsContent>
      </Tabs>

      {dlg?.kind === 'add' && <TargetFormDialog projectId={pid} profiles={p.profiles ?? []} onClose={close} />}
      {dlg?.kind === 'edit' && <TargetFormDialog key={dlg.t.id} projectId={pid} profiles={p.profiles ?? []} target={dlg.t} onClose={close} onDelete={() => setDlg({ kind: 'delete', t: dlg.t })} />}
      {dlg?.kind === 'delete' && <DeleteTargetDialog projectId={pid} target={dlg.t} onClose={close} />}
      {dlg?.kind === 'appliers' && <AppliersDialog projectId={pid} target={dlg.t} onClose={close} />}
      {folderDlg && <ChangeFolderDialog project={p} onClose={() => setFolderDlg(false)} />}
      {delProject && <DeleteProjectDialog project={p} onClose={() => setDelProject(false)} />}
    </div>
  )
}
