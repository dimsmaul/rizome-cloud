import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { AlertCircle, CircleCheck, CloudOff, Database, Folder, FolderGit2, GitBranch, GitCompareArrows, MoreHorizontal, Plus, RefreshCw, Search, ShieldCheck } from 'lucide-react'
import { api, errorMessage, queryClient } from '@/lib/api'
import { useCan } from '@/lib/auth'
import type { Project as ApiProject } from '@/lib/types'
import { QueryError } from '@/components/shared'
import { EmptyState } from '@/components/rz/EmptyState'
import { PageHeader } from '@/components/rz/PageHeader'
import { StatCard } from '@/components/rz/StatCard'
import { StatusBadge } from '@/components/rz/StatusBadge'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useGithub } from '@/pages/Settings'

type Project = ApiProject & { commit_subject?: string | null }

const short = (s: string | null | undefined) => (s ? s.slice(0, 7) : '—')
const repoLabel = (u: string) => u.replace(/^https?:\/\//, '').replace(/\.git$/, '')

function ago(s: string | null | undefined) {
  if (!s) return '—'
  const m = Math.max(0, Math.round((Date.now() - new Date(s).getTime()) / 60000))
  if (isNaN(m)) return s
  if (m < 60) return `${m} min ago`
  if (m < 1440) return `${Math.floor(m / 60)} h ago`
  return `${Math.floor(m / 1440)} d ago`
}

function RowMenu({ p }: { p: Project }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label="Project actions" className="text-muted-foreground">
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem asChild>
          <Link to={`/projects/${p.id}`}>Open</Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function NewProjectDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [f, setF] = useState({ name: '', repo_url: '', branch: 'main', path: '', token: '' })
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value })
  const admin = useCan('admin')
  const connected = !!useGithub().data?.connected
  const [pick, setPick] = useState<'public' | 'github' | 'token' | null>(null)
  const access = pick ?? (connected ? 'github' : 'public')
  const create = useMutation({
    mutationFn: () =>
      api.post<Project>('/projects', {
        ...f,
        token: access === 'token' ? f.token || undefined : undefined,
        ...(access === 'github' && { use_github: true }),
      }),
    onSuccess: (p) => {
      toast.success(`Project ${p.name} created`)
      queryClient.invalidateQueries({ queryKey: ['projects'] })
      setF({ name: '', repo_url: '', branch: 'main', path: '', token: '' })
      setPick(null)
      onOpenChange(false)
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New project</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault()
            create.mutate()
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="p-name">Name</Label>
            <Input id="p-name" required value={f.name} onChange={set('name')} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="p-repo">Repository URL</Label>
            <Input id="p-repo" required value={f.repo_url} onChange={set('repo_url')} placeholder="https://github.com/org/repo.git" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="p-branch">Branch</Label>
              <Input id="p-branch" required value={f.branch} onChange={set('branch')} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="p-path">Path</Label>
              <Input id="p-path" value={f.path} onChange={set('path')} placeholder="auto-detect" />
            </div>
          </div>
          <p className="text-muted-foreground -mt-1 text-xs">Leave empty to find rizome.hcl automatically.</p>
          <div className="space-y-1.5">
            <Label id="p-access-label">Repository access</Label>
            <div role="radiogroup" aria-labelledby="p-access-label" className="bg-muted flex rounded-md p-0.5">
              {(
                [
                  ['public', 'Public repo'],
                  ['github', 'GitHub connection'],
                  ['token', 'Access token'],
                ] as const
              ).map(([v, label]) => (
                <Button
                  key={v}
                  type="button"
                  role="radio"
                  aria-checked={access === v}
                  size="sm"
                  variant={access === v ? 'outline' : 'ghost'}
                  className={`flex-1 ${access === v ? '' : 'text-muted-foreground'}`}
                  disabled={v === 'github' && !connected}
                  onClick={() => setPick(v)}
                >
                  {label}
                </Button>
              ))}
            </div>
            {!connected && (
              <p className="text-muted-foreground text-xs">
                {admin ? (
                  <Link to="/settings" className="underline underline-offset-2 hover:text-foreground">Connect GitHub in Settings</Link>
                ) : (
                  'Connect GitHub in Settings'
                )}
              </p>
            )}
          </div>
          {access === 'token' && (
            <div className="space-y-1.5">
              <Label htmlFor="p-token">Access token (optional)</Label>
              <Input id="p-token" type="password" autoComplete="off" value={f.token} onChange={set('token')} />
            </div>
          )}
          <DialogFooter>
            <Button type="submit" disabled={create.isPending}>
              {create.isPending ? 'Creating…' : 'Create'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function SyncStatus({ p }: { p: Project }) {
  const e = p.sync_error?.[0]
  return e ? (
    <span className="text-destructive flex min-w-0 items-center gap-1.5 text-[13px]" title={e.message}>
      <AlertCircle className="size-3.5 shrink-0" />
      <span className="truncate">{[e.code, e.message].filter(Boolean).join(' ')}</span>
    </span>
  ) : (
    <span className="text-muted-foreground flex items-center gap-1.5 text-[13px] font-normal">
      <CircleCheck className="text-success size-3.5" /> Synced
    </span>
  )
}

function DriftBadge({ p }: { p: Project }) {
  if (p.drift_targets === undefined) return <span className="text-muted-foreground">—</span>
  return p.drift_targets > 0 ? <StatusBadge status="drift" label={`${p.drift_targets} drift`} /> : <StatusBadge status="in_sync" label="in sync" />
}

const pgChip = (p: Project) =>
  p.postgres != null && (
    <Badge variant="outline" className="bg-card rounded-md border px-1.5 font-mono text-[11px] font-normal">
      PG {p.postgres}
    </Badge>
  )

function ProjectCard({ p }: { p: Project }) {
  return (
    <div className="bg-card relative rounded-lg border p-4 transition-colors hover:border-foreground/20">
      <div className="flex items-start gap-3">
        <div className="bg-brand-muted text-brand flex size-8 shrink-0 items-center justify-center rounded-md">
          <Folder className="size-4" />
        </div>
        <div className="min-w-0 flex-1">
          <Link to={`/projects/${p.id}`} className="block truncate text-sm font-medium after:absolute after:inset-0">
            {p.name}
          </Link>
          <div className="text-muted-foreground truncate font-mono text-xs">{repoLabel(p.repo_url)}</div>
        </div>
        <div className="relative -mt-1 -mr-1">
          <RowMenu p={p} />
        </div>
      </div>
      <div className="text-muted-foreground mt-3 flex items-center gap-1.5 text-xs">
        <GitBranch className="size-3.5 shrink-0" />
        <span className="font-mono">{p.branch}</span>
        <span>·</span>
        <span className="text-foreground font-mono">{short(p.commit)}</span>
        {p.commit_subject && <span className="truncate">{p.commit_subject}</span>}
      </div>
      <div className="mt-3 flex items-center gap-1.5">
        {pgChip(p)}
        <Badge variant="outline" className="bg-card rounded-md border px-1.5 text-[11px] font-normal">
          {p.target_count ?? '—'} targets
        </Badge>
        <DriftBadge p={p} />
      </div>
      <div className="mt-4 flex items-center justify-between gap-3 border-t pt-3 text-xs">
        <SyncStatus p={p} />
        {!p.sync_error?.length && <span className="text-muted-foreground shrink-0">{ago(p.synced_at)}</span>}
      </div>
    </div>
  )
}

const heads = ['Project', 'Repository', 'Branch', 'Commit', 'Postgres', 'Targets', 'Drift', 'Last sync', 'Sync']
const TH = 'h-[34px] px-3'
const TD = 'p-3'

export default function ProjectsPage() {
  const admin = useCan('admin')
  const [open, setOpen] = useState(false)
  const [params, setParams] = useSearchParams()
  const cards = params.get('view') === 'cards'
  const setView = (v: 'table' | 'cards') => setParams(v === 'cards' ? { view: 'cards' } : {}, { replace: true })
  const { data, error, isLoading, refetch, isFetching } = useQuery({ queryKey: ['projects'], queryFn: () => api.get<Project[]>('/projects') })
  const awaiting = useQuery({ queryKey: ['deployments', 'ready'], queryFn: () => api.get<unknown[]>('/deployments?status=ready') })
  const [q, setQ] = useState('')
  const [drift, setDrift] = useState('all')
  const [pg, setPg] = useState('any')
  const all = data ?? []
  const pgs = [...new Set(all.map((p) => p.postgres).filter((v): v is number => v != null))].sort((a, b) => a - b)
  const list = all.filter((p) => {
    const s = q.trim().toLowerCase()
    if (s && !p.name.toLowerCase().includes(s) && !p.repo_url.toLowerCase().includes(s)) return false
    if (pg !== 'any' && String(p.postgres) !== pg) return false
    const d = (p.drift_targets ?? 0) > 0
    return drift === 'all' || (drift === 'drift' ? d : !d)
  })
  const buildErrors = all.filter((p) => !!p.sync_error?.length).length
  const driftSum = all.reduce((n, p) => n + (p.drift_targets ?? 0), 0)
  const driftProjects = all.filter((p) => (p.drift_targets ?? 0) > 0).length
  const targetSum = all.reduce((n, p) => n + (p.target_count ?? 0), 0)

  return (
    <div>
      <PageHeader
        title="Projects"
        description={data ? `${all.length} project${all.length === 1 ? '' : 's'} · ${targetSum} target${targetSum === 1 ? '' : 's'}` : 'Git repositories holding rizome schemas'}
        actions={
          admin && (
            <Button onClick={() => setOpen(true)}>
              <Plus /> New project
            </Button>
          )
        }
      />
      <NewProjectDialog open={open} onOpenChange={setOpen} />
      {isLoading && (
        <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="bg-card rounded-lg border p-4">
              <Skeleton className="h-3 w-20" />
              <Skeleton className="mt-3 h-6 w-10" />
            </div>
          ))}
        </div>
      )}
      {data && all.length > 0 && (
        <>
          <div className={`mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4 ${cards ? 'hidden' : ''}`}>
            <StatCard icon={<FolderGit2 />} label="Projects" value={all.length} hint={`${buildErrors} with build errors`} />
            <StatCard icon={<Database />} label="Targets" value={targetSum} />
            <StatCard icon={<GitCompareArrows />} label="Drift" value={driftSum} hint={`across ${driftProjects} projects`} valueClassName={driftSum > 0 ? 'text-destructive' : undefined} />
            {awaiting.data && <StatCard icon={<ShieldCheck />} label="Awaiting approval" value={awaiting.data.length} hint="plans" valueClassName={awaiting.data.length > 0 ? 'text-warning' : undefined} />}
          </div>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <div className="relative w-70">
              <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
              <Input className="pl-8" placeholder="Filter projects…" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <Select value={drift} onValueChange={setDrift}>
              <SelectTrigger className="w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All drift states</SelectItem>
                <SelectItem value="drift">Drift</SelectItem>
                <SelectItem value="sync">In sync</SelectItem>
              </SelectContent>
            </Select>
            <Select value={pg} onValueChange={setPg}>
              <SelectTrigger className="w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="any">Any Postgres</SelectItem>
                {pgs.map((v) => (
                  <SelectItem key={v} value={String(v)}>
                    PG {v}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="bg-muted ml-auto flex rounded-md p-0.5">
              <Button size="sm" variant={cards ? 'ghost' : 'outline'} className={cards ? 'text-muted-foreground' : ''} onClick={() => setView('table')}>
                Table
              </Button>
              <Button size="sm" variant={cards ? 'outline' : 'ghost'} className={cards ? '' : 'text-muted-foreground'} onClick={() => setView('cards')}>
                Cards
              </Button>
            </div>
          </div>
        </>
      )}
      {error ? (
        <div className="bg-card rounded-lg border">
          <EmptyState
            className="py-14"
            icon={<CloudOff className="text-destructive" />}
            title="Couldn't load projects"
            text="Projects appear here once the API answers."
            action={
              <div className="flex flex-col items-center gap-4">
                <div className="w-full max-w-xl text-left">
                  <QueryError error={error} />
                </div>
                <Button variant="outline" disabled={isFetching} onClick={() => refetch()}>
                  <RefreshCw /> Retry
                </Button>
              </div>
            }
          />
        </div>
      ) : isLoading ? (
        cards ? (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-[168px] rounded-lg" />
            ))}
          </div>
        ) : (
          <div className="bg-card overflow-hidden rounded-lg border">
            <div className="bg-muted/50 flex h-[34px] items-center gap-4 border-b px-3">
              {heads.map((h) => (
                <span key={h} className="text-muted-foreground flex flex-1 items-center text-[11px] font-medium tracking-wide uppercase">
                  {h}
                </span>
              ))}
            </div>
            {[0, 1, 2, 3, 4, 5, 6].map((i) => (
              <div key={i} className="flex h-[51px] items-center gap-4 border-b px-3 last:border-b-0">
                {heads.map((h) => (
                  <Skeleton key={h} className="h-3 flex-1" />
                ))}
              </div>
            ))}
          </div>
        )
      ) : !data?.length ? (
        <div className="bg-card rounded-lg border">
          <EmptyState
            className="py-14"
            icon={<FolderGit2 />}
            title="Register your first project"
            text="Point rizome cloud at a Git repo with a db/ folder. It clones the branch and builds the schema."
            action={
              admin ? (
                <Button onClick={() => setOpen(true)}>
                  <Plus /> New project
                </Button>
              ) : (
                <span className="text-muted-foreground text-[13px]">Ask an admin to add a project.</span>
              )
            }
          />
        </div>
      ) : cards ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {list.map((p) => (
            <ProjectCard key={p.id} p={p} />
          ))}
        </div>
      ) : (
        <div className="bg-card overflow-hidden rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                {heads.map((h) => (
                  <TableHead key={h} className={h === 'Targets' ? `${TH} text-right` : TH}>
                    {h}
                  </TableHead>
                ))}
                <TableHead className="h-[34px] w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.map((p) => (
                <TableRow key={p.id} className="h-[51px]">
                  <TableCell className={TD}>
                    <Link to={`/projects/${p.id}`} className="text-sm font-medium hover:underline">
                      {p.name}
                    </Link>
                    <div className="text-muted-foreground max-w-48 truncate font-mono text-xs">{p.path ? `${p.path}/` : '/'}</div>
                  </TableCell>
                  <TableCell className={`${TD} max-w-56`}>
                    <span className="flex items-center gap-1.5 font-mono text-xs">
                      <Folder className="text-muted-foreground size-3.5 shrink-0" />
                      <span className="truncate">{repoLabel(p.repo_url)}</span>
                    </span>
                  </TableCell>
                  <TableCell className={TD}>
                    <span className="flex items-center gap-1.5 font-mono text-xs">
                      <GitBranch className="text-muted-foreground size-3.5 shrink-0" />
                      {p.branch}
                    </span>
                  </TableCell>
                  <TableCell className={`${TD} max-w-44`}>
                    <div className="font-mono text-xs">{short(p.commit)}</div>
                    {p.commit_subject && <div className="text-muted-foreground truncate text-xs">{p.commit_subject}</div>}
                  </TableCell>
                  <TableCell className={TD}>{pgChip(p) || '—'}</TableCell>
                  <TableCell className={`${TD} text-right`}>{p.target_count ?? '—'}</TableCell>
                  <TableCell className={TD}>
                    <DriftBadge p={p} />
                  </TableCell>
                  <TableCell className={`${TD} text-muted-foreground text-[13px]`}>{ago(p.synced_at)}</TableCell>
                  <TableCell className={`${TD} max-w-44`}>
                    <SyncStatus p={p} />
                  </TableCell>
                  <TableCell className="w-10 py-3 pr-3 pl-0">
                    <RowMenu p={p} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  )
}
