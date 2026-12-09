import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { ChevronRight, Search } from 'lucide-react'
import { KindChip } from '@/components/rz/KindChip'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { QueryError, shortHash } from '@/components/shared'
import { api } from '@/lib/api'
import type { NodeListItem } from '@/lib/types'

const ALL = 'all'
const MAX_ROWS = 500
const KIND_ORDER = ['table', 'column', 'index', 'function', 'view', 'trigger', 'extension']

export default function NodesTab({ projectId, commit }: { projectId: number; commit: string }) {
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState(ALL)
  const [feature, setFeature] = useState(ALL)

  const q = useQuery({
    queryKey: ['nodes', projectId, commit],
    queryFn: () => api.get<NodeListItem[]>(`/projects/${projectId}/nodes`),
    staleTime: Infinity,
  })

  const nodes = useMemo(
    () => [...(q.data ?? [])].sort((a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id)),
    [q.data],
  )
  const kinds = useMemo(() => {
    const rank = (k: string) => (KIND_ORDER.includes(k) ? KIND_ORDER.indexOf(k) : KIND_ORDER.length)
    return [...new Set(nodes.map((n) => n.kind))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
  }, [nodes])
  const features = useMemo(() => [...new Set(nodes.map((n) => n.feature).filter(Boolean))].sort(), [nodes])
  const filtered = useMemo(() => {
    const s = search.trim().toLowerCase()
    return nodes.filter(
      (n) => (kind === ALL || n.kind === kind) && (feature === ALL || n.feature === feature) && (!s || n.id.toLowerCase().includes(s)),
    )
  }, [nodes, search, kind, feature])

  if (q.isLoading) {
    return (
      <div className="space-y-2">
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} className="h-9 w-full" />
        ))}
      </div>
    )
  }
  if (q.error) return <QueryError error={q.error} />

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-72">
          <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
          <Input
            aria-label="Search nodes by id"
            placeholder="Filter by node id…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-8"
          />
        </div>
        <ToggleGroup type="single" size="sm" spacing={0} className="bg-muted/50 rounded-lg border p-0.5" aria-label="Filter by kind" value={kind} onValueChange={(v) => setKind(v || ALL)}>
          <ToggleGroupItem value={ALL} className="text-muted-foreground data-[state=on]:bg-background data-[state=on]:text-foreground data-[state=on]:shadow-xs">All</ToggleGroupItem>
          {kinds.map((k) => (
            <ToggleGroupItem key={k} value={k} className="text-muted-foreground data-[state=on]:bg-background data-[state=on]:text-foreground data-[state=on]:shadow-xs">{k}</ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Select value={feature} onValueChange={setFeature}>
          <SelectTrigger aria-label="Filter by feature" className="ml-auto w-44">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All features</SelectItem>
            {features.map((f) => (
              <SelectItem key={f} value={f}>
                {f}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {filtered.length === 0 ? (
        <p className="text-muted-foreground text-sm">{nodes.length === 0 ? 'No nodes in this project.' : 'No nodes match the filters.'}</p>
      ) : (
        <>
          <div className="overflow-hidden rounded-lg border">
          <Table>
            <TableHeader className="bg-muted/50 [&_th]:text-muted-foreground [&_th]:text-xs [&_th]:font-normal [&_th]:tracking-wide [&_th]:uppercase">
              <TableRow>
                <TableHead>Node</TableHead>
                <TableHead>Kind</TableHead>
                <TableHead>Feature</TableHead>
                <TableHead>Hash</TableHead>
                <TableHead>Source</TableHead>
                <TableHead className="w-8" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.slice(0, MAX_ROWS).map((n) => (
                <TableRow key={n.id}>
                  <TableCell>
                    <Link
                      to={`/projects/${projectId}/nodes/${encodeURIComponent(n.id)}`}
                      className="focus-visible:ring-ring rounded-sm font-mono text-[13px] hover:underline focus-visible:ring-2 focus-visible:outline-none"
                    >
                      {n.id.startsWith(`${n.kind}:`) ? n.id.slice(n.kind.length + 1) : n.id}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <KindChip kind={n.kind} />
                  </TableCell>
                  <TableCell>{n.feature}</TableCell>
                  <TableCell className="font-mono text-xs">{shortHash(n.hash)}</TableCell>
                  <TableCell className="text-muted-foreground font-mono text-xs">
                    {n.file}:{n.line}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    <ChevronRight className="size-4" />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          </div>
          {filtered.length > MAX_ROWS && (
            <p className="text-muted-foreground text-sm">showing first {MAX_ROWS} — refine the search</p>
          )}
        </>
      )}
    </div>
  )
}
