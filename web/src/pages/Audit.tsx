import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { Download } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { QueryError } from '@/components/shared'
import { FilterBar } from '@/components/rz/FilterBar'
import { PageHeader } from '@/components/rz/PageHeader'
import { api } from '@/lib/api'
import type { AuditEntry, Project, Target } from '@/lib/types'

const PAGE = 50

function Detail({ detail }: { detail: unknown }) {
  const empty = detail == null || (typeof detail === 'object' && Object.keys(detail).length === 0)
  if (empty) return <span className="text-muted-foreground">—</span>
  const full = JSON.stringify(detail, null, 2)
  const short =
    typeof detail === 'object'
      ? Object.entries(detail as Record<string, unknown>)
          .map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`)
          .join(' ')
      : String(detail)
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="block max-w-md truncate font-mono text-xs">{short}</span>
      </TooltipTrigger>
      <TooltipContent className="max-w-lg">
        <pre className="font-mono text-xs break-all whitespace-pre-wrap">{full}</pre>
      </TooltipContent>
    </Tooltip>
  )
}

export default function AuditPage() {
  const [params, setParams] = useSearchParams()
  const project = params.get('project_id') ?? ''
  const target = params.get('target_id') ?? ''
  const action = params.get('action') ?? ''
  const user = params.get('user') ?? ''
  const from = params.get('from') ?? ''
  const to = params.get('to') ?? ''

  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(patch)) v ? next.set(k, v) : next.delete(k)
    setParams(next, { replace: true })
  }

  const projects = useQuery({ queryKey: ['projects'], queryFn: () => api.get<Project[]>('/projects') })
  const targets = useQuery({
    queryKey: ['targets', project],
    queryFn: () => api.get<Target[]>(`/projects/${project}/targets`),
    enabled: !!project,
  })

  const filters = { project_id: project, target_id: target, action, user, from, to }
  const activeCount = Object.values(filters).filter(Boolean).length
  const audit = useInfiniteQuery({
    queryKey: ['audit', filters],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => {
      const q = new URLSearchParams({ limit: String(PAGE) })
      for (const [k, v] of Object.entries(filters)) if (v) q.set(k, k === 'from' ? `${v}T00:00:00Z` : k === 'to' ? `${v}T23:59:59Z` : v)
      if (pageParam) q.set('before_id', String(pageParam))
      return api.get<AuditEntry[]>(`/audit?${q}`)
    },
    getNextPageParam: (last) => (last.length >= PAGE ? last[last.length - 1].id : undefined),
  })
  const rows = audit.data?.pages.flat()

  const exportCsv = () => {
    const cell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
    const lines = [['id', 'at', 'user', 'action', 'project_id', 'target_id', 'detail']].concat(
      (rows ?? []).map((e) => [e.id, e.at, e.user_email, e.action, e.project_id, e.target_id, JSON.stringify(e.detail ?? {})].map(String)),
    )
    const url = URL.createObjectURL(new Blob([lines.map((l) => l.map(cell).join(',')).join('\n')], { type: 'text/csv' }))
    const a = document.createElement('a')
    a.href = url
    a.download = 'audit-log.csv'
    a.click()
    URL.revokeObjectURL(url)
  }

  const projectName =(id: number | null) => (id == null ? '—' : (projects.data?.find((p) => p.id === id)?.name ?? `#${id}`))
  const targetName = (e: AuditEntry) =>
    e.target_id == null ? '—' : (targets.data?.find((t) => t.id === e.target_id)?.name ?? `#${e.target_id}`)

  return (
    <>
      <PageHeader title="Audit log" description="Every sensitive action, newest first. The log is append-only: entries cannot be edited or deleted." />
      <FilterBar
        activeCount={activeCount}
        onClear={() => set({ project_id: '', target_id: '', action: '', user: '', from: '', to: '' })}
        actions={
          <Button variant="outline" disabled={!rows?.length} onClick={exportCsv}>
            <Download /> Export CSV
          </Button>
        }
      >
        <Select value={project || 'all'} onValueChange={(v) => set({ project_id: v === 'all' ? '' : v, target_id: '' })}>
          <SelectTrigger className="w-48">
            <SelectValue placeholder="Project" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All projects</SelectItem>
            {projects.data?.map((p) => (
              <SelectItem key={p.id} value={String(p.id)}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={target || 'all'} onValueChange={(v) => set({ target_id: v === 'all' ? '' : v })} disabled={!project}>
          <SelectTrigger className="w-48">
            <SelectValue placeholder="Target" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All targets</SelectItem>
            {targets.data?.map((t) => (
              <SelectItem key={t.id} value={String(t.id)}>
                {t.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Input className="w-40" placeholder="Action (e.g. apply)" value={action} onChange={(e) => set({ action: e.target.value })} />
        <Input className="w-44" placeholder="User email" value={user} onChange={(e) => set({ user: e.target.value })} />
        <Input className="w-36" type="date" aria-label="From" value={from} onChange={(e) => set({ from: e.target.value })} />
        <Input className="w-36" type="date" aria-label="To" value={to} onChange={(e) => set({ to: e.target.value })} />
      </FilterBar>
      {audit.error && <QueryError error={audit.error} />}
      {audit.isPending ? (
        <Skeleton className="h-48 w-full" />
      ) : (
        <div className="overflow-hidden rounded-lg border [&_tr:last-child]:border-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Time (UTC)</TableHead>
              <TableHead>User</TableHead>
              <TableHead>Action</TableHead>
              <TableHead>Project</TableHead>
              <TableHead>Target</TableHead>
              <TableHead>Detail</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows?.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="text-muted-foreground text-center">
                  No entries.
                </TableCell>
              </TableRow>
            )}
            {rows?.map((e) => (
              <TableRow key={e.id}>
                <TableCell className="text-muted-foreground font-mono text-xs whitespace-nowrap">{new Date(e.at).toISOString().slice(0, 19).replace('T', ' ')}</TableCell>
                <TableCell>{e.user_email}</TableCell>
                <TableCell>
                  <Badge variant="outline" className="font-mono">
                    {e.action}
                  </Badge>
                </TableCell>
                <TableCell>{projectName(e.project_id)}</TableCell>
                <TableCell>{targetName(e)}</TableCell>
                <TableCell>
                  <Detail detail={e.detail} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        </div>
      )}
      {audit.hasNextPage && (
        <div className="mt-4 flex justify-center">
          <Button variant="outline" size="sm" disabled={audit.isFetchingNextPage} onClick={() => audit.fetchNextPage()}>
            {audit.isFetchingNextPage ? 'Loading…' : 'Load more'}
          </Button>
        </div>
      )}
    </>
  )
}
