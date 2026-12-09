import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Background,
  BackgroundVariant,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { ArrowLeft, ArrowRight, Download, Search, SearchX, X } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { EmptyState } from '@/components/rz/EmptyState'
import { QueryError } from '@/components/shared'
import { NodeCardView } from '@/components/schema/NodeCardView'
import { api } from '@/lib/api'
import type { Graph, GraphNode as RawNode } from '@/lib/types'
import { elk } from './lineage/elk'
import { GraphNode, KindChip, controlsCls, type LineageNode } from './lineage/GraphNode'

const ALL = 'all'
const NODE_W = 176
const NODE_H = 40

type Dir = 'up' | 'both' | 'down'

const seg = 'bg-muted gap-0.5 rounded-lg p-0.5'
const segItem = 'h-6 rounded-md px-1.5 text-xs font-normal data-[state=on]:bg-background data-[state=on]:font-medium data-[state=on]:shadow-xs'

const nodeTypes = { lineage: GraphNode }

/** BFS closure of `start` over adjacency `adj`, up to `depth` hops. */
function reach(start: string, adj: Map<string, string[]>, depth: number) {
  const seen = new Set<string>()
  let frontier = [start]
  for (let d = 0; d < depth && frontier.length; d++) {
    const next: string[] = []
    for (const f of frontier)
      for (const n of adj.get(f) ?? [])
        if (n !== start && !seen.has(n)) {
          seen.add(n)
          next.push(n)
        }
    frontier = next
  }
  return seen
}

function push(m: Map<string, string[]>, k: string, v: string) {
  const a = m.get(k)
  if (a) a.push(v)
  else m.set(k, [v])
}

function Canvas({
  nodes,
  edges,
  matches,
  onSelect,
}: {
  nodes: LineageNode[]
  edges: Edge[]
  matches: string[]
  onSelect: (id: string | null) => void
}) {
  const { fitView } = useReactFlow()
  const matchKey = matches.join('|')
  useEffect(() => {
    if (matches.length) fitView({ nodes: matches.map((id) => ({ id })), duration: 300, maxZoom: 1.2 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchKey])
  return (
    <ReactFlow
      className="bg-canvas!"
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      fitView
      fitViewOptions={{ maxZoom: 1.2, padding: '6%' }}
      minZoom={0.1}
      proOptions={{ hideAttribution: true }}
      nodesConnectable={false}
      nodesDraggable={false}
      onNodeClick={(_, n) => onSelect(n.id)}
      onPaneClick={() => onSelect(null)}
    >
      <Background variant={BackgroundVariant.Dots} className="bg-canvas!" color="var(--canvas-dot)" size={1.6} gap={18} />
      <Controls showInteractive={false} className={controlsCls} />
    </ReactFlow>
  )
}

export default function LineageTab({ projectId, profiles, commit }: { projectId: number; profiles: string[]; commit: string }) {
  const [profile, setProfile] = useState(ALL)
  const [search, setSearch] = useState('')
  const [kindFilter, setKindFilter] = useState(ALL)
  const [showColumnsSwitch, setShowColumns] = useState(false)
  const showColumns = showColumnsSwitch || kindFilter === 'column'
  const [dir, setDir] = useState<Dir>('both')
  const [depth, setDepth] = useState('2')
  const [selected, setSelected] = useState<string | null>(null) // raw node id
  const [pos, setPos] = useState<{ ready: Record<string, { x: number; y: number }>; version: number }>({ ready: {}, version: 0 })
  const [layoutError, setLayoutError] = useState<string | null>(null)

  const q = useQuery({
    queryKey: ['graph', projectId, commit, profile === ALL ? '' : profile],
    staleTime: Infinity,
    queryFn: () => api.get<Graph>(`/projects/${projectId}/graph${profile === ALL ? '' : `?profile=${encodeURIComponent(profile)}`}`),
  })

  const rawNodes = useMemo(() => q.data?.nodes ?? [], [q.data])
  const rawEdges = useMemo(() => q.data?.edges ?? [], [q.data])
  const kinds = useMemo(() => {
    const order = ['table', 'column', 'index', 'function', 'view', 'trigger', 'extension', 'type']
    const rank = (k: string) => (order.includes(k) ? order.indexOf(k) : order.length)
    return [...new Set(rawNodes.map((n) => n.kind))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
  }, [rawNodes])

  // Collapse children into parent tables, re-point edges, drop self-loops, dedupe, apply kind filter.
  const model = useMemo(() => {
    const byId = new Map(rawNodes.map((n) => [n.id, n]))
    const target = (id: string) => {
      const p = byId.get(id)?.parent
      return !showColumns && p && byId.has(p) ? p : id
    }
    const children = new Map<string, string[]>()
    const visible: RawNode[] = []
    for (const n of rawNodes) {
      if (target(n.id) !== n.id) push(children, target(n.id), n.id)
      else if (kindFilter === ALL || n.kind === kindFilter) visible.push(n)
    }
    const ids = new Set(visible.map((n) => n.id))
    const seen = new Set<string>()
    const links: { used: string; user: string }[] = []
    for (const e of rawEdges) {
      const used = target(e.to)
      const user = target(e.from)
      const k = `${used}\n${user}`
      if (used === user || !ids.has(used) || !ids.has(user) || seen.has(k)) continue
      seen.add(k)
      links.push({ used, user })
    }
    return { visible, links, children, target }
  }, [rawNodes, rawEdges, showColumns, kindFilter])

  // Layout depends on structure only; highlighting is applied afterwards without relayout.
  useEffect(() => {
    let cancelled = false
    setLayoutError(null)
    elk
      .layout({
        id: 'root',
        layoutOptions: {
          'elk.algorithm': 'layered',
          'elk.direction': 'RIGHT',
          'elk.spacing.nodeNode': '24',
          'elk.layered.spacing.nodeNodeBetweenLayers': '90',
        },
        children: model.visible.map((n) => ({ id: n.id, width: NODE_W, height: NODE_H })),
        // used node is the source, so it lands left of its users
        edges: model.links.map((l, i) => ({ id: `e${i}`, sources: [l.used], targets: [l.user] })),
      })
      .then((res) => {
        if (cancelled) return
        const ready: Record<string, { x: number; y: number }> = {}
        for (const c of res.children ?? []) ready[c.id] = { x: c.x ?? 0, y: c.y ?? 0 }
        setPos((p) => ({ ready, version: p.version + 1 }))
      })
      .catch((e) => {
        if (!cancelled) setLayoutError(e instanceof Error ? e.message : String(e))
      })
    return () => {
      cancelled = true
    }
  }, [model])

  const sel = selected ? model.target(selected) : null
  const adj = useMemo(() => {
    const up = new Map<string, string[]>() // user -> used
    const down = new Map<string, string[]>() // used -> user
    for (const l of model.links) {
      push(up, l.user, l.used)
      push(down, l.used, l.user)
    }
    return { up, down }
  }, [model])
  const { upstream, downstream, related } = useMemo(() => {
    if (!sel) return { related: null, upstream: new Set<string>(), downstream: new Set<string>() }
    const lim = depth === 'all' ? Infinity : Number(depth)
    const u = dir === 'down' ? new Set<string>() : reach(sel, adj.up, lim)
    const d = dir === 'up' ? new Set<string>() : reach(sel, adj.down, lim)
    return { related: new Set([sel, ...u, ...d]), upstream: u, downstream: d }
  }, [adj, sel, dir, depth])

  const needle = search.trim().toLowerCase()
  const matches = useMemo(() => {
    if (!needle) return []
    const hit = new Set<string>()
    for (const n of rawNodes) if (n.id.toLowerCase().includes(needle)) hit.add(model.target(n.id))
    return model.visible.filter((n) => hit.has(n.id)).map((n) => n.id)
  }, [needle, rawNodes, model])
  const matchSet = useMemo(() => new Set(matches), [matches])

  // Structure-only nodes: rebuilt on layout/model change, not on click.
  const baseNodes = useMemo(
    () =>
      model.visible
        .filter((n) => pos.ready[n.id])
        .map((n) => ({ n, position: pos.ready[n.id], children: model.children.get(n.id) ?? [] })),
    [model, pos],
  )

  const flowNodes: LineageNode[] = useMemo(
    () =>
      baseNodes.map(({ n, position, children }) => ({
        id: n.id,
        type: 'lineage',
        position,
        data: {
          id: n.id,
          kind: n.kind,
          feature: n.feature,
          children,
          mark: !related ? 'none' : n.id === sel ? 'selected' : related.has(n.id) ? 'related' : 'dim',
          match: matchSet.has(n.id),
        },
      })),
    [baseNodes, related, sel, matchSet],
  )

  const flowEdges: Edge[] = useMemo(
    () =>
      model.links.map((l, i) => {
        const on = !related || (related.has(l.used) && related.has(l.user))
        return {
          id: `e${i}`,
          source: l.used,
          target: l.user,
          style: { opacity: on ? 1 : 0.15, stroke: related && on ? 'var(--brand)' : 'var(--muted-foreground)', strokeWidth: related && on ? 1.5 : 1 },
        }
      }),
    [model, related],
  )

  function exportJson() {
    const blob = new Blob([JSON.stringify({ nodes: model.visible, edges: model.links }, null, 2)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `lineage-${projectId}.json`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const legend = (
    <div className="bg-card absolute bottom-3 left-14 z-10 flex gap-1.5 rounded-lg border p-1.5 shadow-xs">
      {kinds.map((k) => (
        <KindChip key={k} kind={k} />
      ))}
    </div>
  )

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="relative w-32">
          <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
          <Input className="pl-8" aria-label="Search nodes" placeholder="Find node…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <ToggleGroup type="single" className={seg} value={kindFilter} onValueChange={(v) => v && setKindFilter(v)} aria-label="Kind">
          <ToggleGroupItem className={segItem} value={ALL}>All</ToggleGroupItem>
          {kinds.map((k) => (
            <ToggleGroupItem key={k} className={segItem} value={k}>{k === 'extension' ? 'ext' : k}</ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Select value={profile} onValueChange={setProfile}>
          <SelectTrigger className="w-36" aria-label="Profile">
            <span className="text-muted-foreground">Profile</span>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All nodes</SelectItem>
            {profiles.map((p) => (
              <SelectItem key={p} value={p}>{p}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <ToggleGroup type="single" className={seg} value={dir} onValueChange={(v) => v && setDir(v as Dir)} aria-label="Direction">
          <ToggleGroupItem className={segItem} value="up">Upstream</ToggleGroupItem>
          <ToggleGroupItem className={segItem} value="both">Both</ToggleGroupItem>
          <ToggleGroupItem className={segItem} value="down">Downstream</ToggleGroupItem>
        </ToggleGroup>
        <Select value={depth} onValueChange={setDepth}>
          <SelectTrigger className="w-24" aria-label="Depth">
            <span className="text-muted-foreground">Depth</span>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {['1', '2', '3'].map((d) => (
              <SelectItem key={d} value={d}>{d}</SelectItem>
            ))}
            <SelectItem value="all">All</SelectItem>
          </SelectContent>
        </Select>
        <div className="flex items-center gap-1.5">
          <Switch id="show-columns" size="sm" checked={showColumns} disabled={kindFilter === 'column'} onCheckedChange={setShowColumns} />
          <Label htmlFor="show-columns" className="text-xs whitespace-nowrap">Show columns</Label>
        </div>
        <Button variant="outline" size="icon" className="ml-auto" aria-label="Export graph" onClick={exportJson} disabled={!model.visible.length}>
          <Download />
        </Button>
      </div>

      {q.error ? (
        <QueryError error={q.error} />
      ) : layoutError ? (
        <Alert variant="destructive">
          <AlertTitle>Graph layout failed</AlertTitle>
          <AlertDescription>{layoutError}</AlertDescription>
        </Alert>
      ) : (
        <div className="flex h-[calc(100vh-17rem)] min-h-[480px] overflow-hidden rounded-xl border">
          <div className="bg-canvas relative min-w-0 flex-1">
            {q.isLoading ? (
              <div className="absolute inset-0 overflow-hidden" aria-busy="true">
                {[
                  ['left-[3%] top-[8%]', 'left-[30%] top-[8%]', 'left-[56%] top-[8%]'],
                  ['left-[3%] top-[30%]', 'left-[56%] top-[30%]', 'left-[78%] top-[30%]'],
                  ['left-[3%] top-[48%]', 'left-[30%] top-[48%]', 'left-[56%] top-[48%]', 'left-[78%] top-[48%]'],
                  ['left-[56%] top-[62%]'],
                  ['left-[3%] top-[76%]', 'left-[56%] top-[76%]', 'left-[78%] top-[76%]'],
                ].flat().map((p) => (
                  <Skeleton key={p} className={`bg-muted/60 absolute h-10 w-44 ${p}`} />
                ))}
              </div>
            ) : model.visible.length === 0 ? (
              <EmptyState
                className="absolute inset-0"
                icon={<SearchX />}
                title="No nodes match"
                text={`Nothing${kindFilter === ALL ? '' : ` of kind “${kindFilter}”`}${needle ? ` matches “${search.trim()}”` : ''} in profile ${profile === ALL ? 'all nodes' : profile}.`}
                action={
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setKindFilter(ALL)
                      setSearch('')
                      setProfile(ALL)
                    }}
                  >
                    <X /> Clear filters
                  </Button>
                }
              />
            ) : (
              <>
                {sel && (
                  <div className="bg-brand-muted text-brand absolute top-3 left-3 z-10 flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium">
                    <ArrowLeft className="size-3" /> {upstream.size} upstream · {downstream.size} downstream <ArrowRight className="size-3" />
                  </div>
                )}
                <ReactFlowProvider>
                  {/* keyed so each new layout refits the view */}
                  <Canvas key={pos.version} nodes={flowNodes} edges={flowEdges} matches={matches} onSelect={setSelected} />
                </ReactFlowProvider>
              </>
            )}
            {legend}
          </div>
          {selected && (
            <aside className="bg-background flex w-[380px] shrink-0 flex-col border-l">
              <div className="flex items-center gap-2 border-b px-4 py-3">
                <KindChip kind={selected.slice(0, selected.indexOf(':'))} />
                <span className="min-w-0 flex-1 truncate font-mono text-sm font-semibold" title={selected}>
                  {selected.slice(selected.indexOf(':') + 1)}
                </span>
                <Button variant="ghost" size="icon-xs" aria-label="Close" onClick={() => setSelected(null)}>
                  <X />
                </Button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-4">
                <NodeCardView projectId={projectId} node={selected} onSelectNode={(id) => setSelected(id)} />
              </div>
            </aside>
          )}
        </div>
      )}
    </div>
  )
}
