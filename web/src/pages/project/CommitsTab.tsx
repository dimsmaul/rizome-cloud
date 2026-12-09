import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { ChevronDown, Copy, Database, FileText, GitCompare, Search } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { EngineErrors, QueryError, fmtTime, shortHash } from '@/components/shared'
import { api, errorMessage } from '@/lib/api'
import { useCan, useMe } from '@/lib/auth'
import type { Commit as BaseCommit, Err, Hazard, Plan, Target } from '@/lib/types'

type Commit = BaseCommit & { changes?: number }

interface Compare {
  hazards?: (Hazard | string)[] | null
  errors?: Err[] | null
  pending: number
  changes: { node: string; op: string }[] | null
}

function PendingBadge({ n }: { n?: number }) {
  if (n == null) return null
  return n === 0 ? (
    <span className="text-muted-foreground text-xs">up to date</span>
  ) : (
    <Badge variant="outline" className="bg-warning-muted text-warning border-transparent">
      {n} pending
    </Badge>
  )
}

function CompareDialog({ target, sha, onClose }: { target: Target; sha: string; onClose: () => void }) {
  const q = useQuery({
    queryKey: ['compare', target.id, sha],
    queryFn: () => api.get<Compare>(`/targets/${target.id}/compare?commit=${encodeURIComponent(sha)}`),
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            Compare {target.name} with <span className="font-mono">{shortHash(sha)}</span>
          </DialogTitle>
          <DialogDescription>{target.environment}</DialogDescription>
        </DialogHeader>
        {q.isPending ? (
          <Skeleton className="h-24 w-full" />
        ) : q.error ? (
          <QueryError error={q.error} />
        ) : (
          <div className="space-y-3">
            <p className="text-sm">
              <span className="font-medium">{q.data.pending}</span> pending
            </p>
            <EngineErrors errors={q.data.errors} />
            {!!q.data.hazards?.length && (
              <ul className="bg-warning-muted text-warning space-y-1 rounded-md p-3 text-sm">
                {q.data.hazards.map((h, i) => (
                  <li key={i}>{typeof h === 'string' ? h : h.message}</li>
                ))}
              </ul>
            )}
            {q.data.changes?.length ? (
              <ul className="max-h-72 divide-y overflow-auto rounded-md border">
                {q.data.changes.map((c, i) => (
                  <li key={i} className="flex items-center justify-between gap-3 px-3 py-1.5 text-sm">
                    <span className="font-mono text-xs break-all">{c.node}</span>
                    <Badge variant="secondary">{c.op}</Badge>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground text-sm">No changes.</p>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

export default function CommitsTab({ projectId, commit }: { projectId: number; commit: string }) {
  const navigate = useNavigate()
  const { data: me } = useMe()
  const canPlan = useCan('operator', 'admin')
  const [search, setSearch] = useState('')
  const [cmp, setCmp] = useState<{ target: Target; sha: string } | null>(null)

  const commits = useQuery({
    queryKey: ['commits', projectId, commit],
    queryFn: () => api.get<Commit[]>(`/projects/${projectId}/commits`),
    staleTime: Infinity,
  })
  const targets = useQuery({
    queryKey: ['targets', projectId],
    queryFn: () => api.get<Target[]>(`/projects/${projectId}/targets`),
    enabled: canPlan,
  })
  // Admins plan on every target; operators only where listed in appliers (absent = allowed).
  const canPlanOn = (t: Target) => me?.role === 'admin' || !t.appliers || t.appliers.some((a) => a.id === me?.id)
  const all = targets.data ?? []
  const showPlan = canPlan && all.some(canPlanOn)

  const plan = useMutation({
    mutationFn: (v: { targetId: number; sha: string }) => api.post<Plan>(`/targets/${v.targetId}/plans`, { to: v.sha }),
    onSuccess: (p) => navigate(`/plans/${p.id}`),
    onError: (e) => toast.error(errorMessage(e)),
  })

  const copy = (sha: string) =>
    navigator.clipboard.writeText(sha).then(
      () => toast.success('Copied sha'),
      () => toast.error('Could not copy'),
    )

  if (commits.isPending) return <Skeleton className="h-64 w-full" />
  if (commits.error) return <QueryError error={commits.error} />
  if (!commits.data?.length) return <p className="text-muted-foreground text-sm">No commits.</p>

  const hasChanges = commits.data.some((c) => c.changes != null)
  const needle = search.trim().toLowerCase()
  const rows = needle
    ? commits.data.filter((c) => [c.subject, c.sha, c.author].some((s) => s?.toLowerCase().includes(needle)))
    : commits.data

  return (
    <>
      <div className="mb-4 flex items-center gap-2">
        <div className="relative w-80">
          <Search className="text-muted-foreground absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
          <Input className="pl-8" placeholder="Search message, sha or author…" aria-label="Search commits" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <span className="text-muted-foreground ml-auto text-sm">
          {commits.data.length} commits · newest first
        </span>
      </div>
      <div className="rounded-lg border">
        <Table>
          <TableHeader className="bg-muted/50 [&_th]:text-muted-foreground [&_th]:text-xs [&_th]:font-normal [&_th]:tracking-wide [&_th]:uppercase">
            <TableRow>
              <TableHead>Commit</TableHead>
              <TableHead>Message</TableHead>
              <TableHead>Author</TableHead>
              <TableHead>Date</TableHead>
              {hasChanges && <TableHead>Changes</TableHead>}
              {showPlan && <TableHead />}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 && (
              <TableRow>
                <TableCell colSpan={6}className="text-muted-foreground text-center">
                  No matching commits.
                </TableCell>
              </TableRow>
            )}
            {rows.map((c) => (
              <TableRow key={c.sha}>
                <TableCell>
                  <span className="flex items-center gap-2">
                    <span className={`size-1.5 rounded-full ${c.sha === commit ? 'bg-success' : 'bg-muted-foreground/30'}`} />
                    <Tooltip>
                      <TooltipTrigger className="font-mono text-xs">{shortHash(c.sha)}</TooltipTrigger>
                      <TooltipContent className="font-mono">{c.sha}</TooltipContent>
                    </Tooltip>
                  </span>
                </TableCell>
                <TableCell>
                  {c.subject}
                  {c.sha === commit && (
                    <Badge variant="secondary" className="bg-success-muted text-success ml-2">
                      synced
                    </Badge>
                  )}
                </TableCell>
                <TableCell>
                  <span className="flex items-center gap-2">
                    <span className="bg-muted text-muted-foreground flex size-5 items-center justify-center rounded-full text-[9px] font-semibold uppercase">
                      {(c.author ?? '?').split(/\s+/).map((w) => w[0]).slice(0, 2).join('')}
                    </span>
                    {c.author}
                  </span>
                </TableCell>
                <TableCell className="text-muted-foreground whitespace-nowrap">{fmtTime(c.date)}</TableCell>
                {hasChanges && (
                  <TableCell className="text-muted-foreground whitespace-nowrap">
                    {c.changes != null && `${c.changes} ${c.changes === 1 ? 'node' : 'nodes'}`}
                  </TableCell>
                )}
                {showPlan && (
                  <TableCell className="text-right">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button size="sm" variant="outline">
                          <FileText />
                          Plan to this commit
                          <ChevronDown />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="min-w-64">
                        <DropdownMenuLabel>
                          Plan <span className="font-mono">{shortHash(c.sha)}</span> to target
                        </DropdownMenuLabel>
                        {all.map((t) => (
                          <DropdownMenuItem key={t.id} className="py-2" disabled={!canPlanOn(t) || plan.isPending} onSelect={() => plan.mutate({ targetId: t.id, sha: c.sha })}>
                            <Database />
                            <span>{t.name}</span>
                            <span className="ml-auto">{canPlanOn(t) ? <PendingBadge n={t.pending_count} /> : <span className="text-muted-foreground text-xs">not an applier</span>}</span>
                          </DropdownMenuItem>
                        ))}
                        <DropdownMenuSeparator />
                        <DropdownMenuSub>
                          <DropdownMenuSubTrigger>
                            <GitCompare />
                            Compare with a target…
                          </DropdownMenuSubTrigger>
                          <DropdownMenuSubContent>
                            {all.map((t) => (
                              <DropdownMenuItem key={t.id} onSelect={() => setCmp({ target: t, sha: c.sha })}>
                                {t.name}
                                <span className="text-muted-foreground text-xs">{t.environment}</span>
                              </DropdownMenuItem>
                            ))}
                          </DropdownMenuSubContent>
                        </DropdownMenuSub>
                        <DropdownMenuItem onSelect={() => copy(c.sha)}>
                          <Copy />
                          Copy sha
                          <DropdownMenuShortcut className="font-mono">{shortHash(c.sha)}</DropdownMenuShortcut>
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {cmp && <CompareDialog target={cmp.target} sha={cmp.sha} onClose={() => setCmp(null)} />}
    </>
  )
}
