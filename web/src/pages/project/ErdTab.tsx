import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Background, BackgroundVariant, Controls, Handle, Position, ReactFlow, type Edge, type Node, type NodeProps } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { Eye, KeyRound, Link2, Table2 } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { QueryError } from '@/components/shared'
import { api } from '@/lib/api'
import type { Graph } from '@/lib/types'
import { elk } from './lineage/elk'
import { controlsCls } from './lineage/GraphNode'

const ALL = 'all'
const NODE_W = 260
const HEAD_H = 36
const ROW_H = 28

type Col = { name: string; pk: boolean; fk: boolean; src: boolean; tgt: boolean }
type TableData = { id: string; total: number; cols: Col[]; view: boolean }
type TableNode = Node<TableData, 'table'>

const seg = 'bg-muted gap-0.5 rounded-lg p-0.5'
const segItem = 'h-6 rounded-md px-2 text-xs font-normal data-[state=on]:bg-background data-[state=on]:font-medium data-[state=on]:shadow-xs'
const dot = 'h-2! w-2! min-h-0! min-w-0! border! border-muted-foreground! bg-card!'
const hidden = 'opacity-0! pointer-events-none!'

function TableCard({ data }: NodeProps<TableNode>) {
  const Icon = data.view ? Eye : Table2
  return (
    <div className={`bg-card w-65 rounded-md border border-t-4 text-xs shadow-sm ${data.view ? 'border-t-kind-view' : 'border-t-kind-table'}`}>
      {/* table-level fallback anchors, only used when an edge has no column endpoints */}
      <Handle type="target" position={Position.Left} className={hidden} />
      <div className="bg-muted/50 flex items-center gap-2 px-3 font-mono font-semibold" style={{ height: HEAD_H - 4 }}>
        <Icon className={`size-3.5 shrink-0 ${data.view ? 'text-kind-view' : 'text-kind-table'}`} />
        <span className="truncate" title={data.id}>{data.id}</span>
        <span className="text-muted-foreground ml-auto font-normal">{data.total}</span>
      </div>
      {data.cols.map((c) => (
        <div key={c.name} className="relative flex items-center gap-2 border-t px-3 font-mono" style={{ height: ROW_H }} title={c.name}>
          <Handle id={`${c.name}-t`} type="target" position={Position.Left} className={c.tgt ? dot : hidden} />
          {c.pk ? <KeyRound className="text-warning size-3 shrink-0" /> : c.fk ? <Link2 className="text-info size-3 shrink-0" /> : <span className="size-3 shrink-0" />}
          <span className="truncate">{c.name}</span>
          <Handle id={`${c.name}-s`} type="source" position={Position.Right} className={c.src ? dot : hidden} />
        </div>
      ))}
      <Handle type="source" position={Position.Right} className={hidden} />
    </div>
  )
}

const nodeTypes = { table: TableCard }
const tableName = (id: string) => id.slice(id.indexOf(':') + 1)
const colName = (id: string) => id.slice(id.lastIndexOf('.') + 1)

export default function ErdTab({ projectId, profiles, commit }: { projectId: number; profiles: string[]; commit: string }) {
  const [profile, setProfile] = useState(ALL)
  const [showViews, setShowViews] = useState(true)
  const [keysOnly, setKeysOnly] = useState(false)
  const [pos, setPos] = useState<Record<string, { x: number; y: number }>>({})
  const [layoutError, setLayoutError] = useState<string | null>(null)

  const q = useQuery({
    queryKey: ['graph', projectId, commit, profile === ALL ? '' : profile],
    staleTime: Infinity,
    queryFn: () => api.get<Graph>(`/projects/${projectId}/graph${profile === ALL ? '' : `?profile=${encodeURIComponent(profile)}`}`),
  })

  const model = useMemo(() => {
    const nodes = q.data?.nodes ?? []
    const isRel = (k: string) => k === 'table' || k === 'view'
    const views = new Set(nodes.filter((n) => n.kind === 'view').map((n) => n.id))
    const tables = new Map(nodes.filter((n) => isRel(n.kind) && (showViews || !views.has(n.id))).map((n) => [n.id, [] as string[]]))
    const columns = new Set<string>()
    const owner = new Map<string, string>()
    for (const n of nodes) {
      if (isRel(n.kind)) owner.set(n.id, n.id)
      else if (n.parent && tables.has(n.parent)) {
        owner.set(n.id, n.parent)
        if (n.kind === 'column') {
          tables.get(n.parent)!.push(colName(n.id))
          columns.add(n.id)
        }
      }
    }
    // `from` uses `to`. An fk node uses two columns: its own table's FK column (right) and the referenced PK (left).
    const edges: { source: string; sourceHandle?: string; target: string; targetHandle?: string }[] = []
    const pk = new Set<string>()
    const fk = new Set<string>()
    const byFk = new Map<string, string[]>()
    const pairSeen = new Set<string>()
    const links: { from: string; to: string }[] = [] // table level, drives the layout
    const covered = new Set<string>() // table pairs already drawn at column level
    for (const e of q.data?.edges ?? []) {
      if (e.from.startsWith('fk:') && columns.has(e.to)) byFk.set(e.from, [...(byFk.get(e.from) ?? []), e.to])
      const from = owner.get(e.from)
      const to = owner.get(e.to)
      if (!from || !to || from === to || pairSeen.has(from + '\n' + to)) continue
      pairSeen.add(from + '\n' + to)
      links.push({ from: to, to: from })
    }
    for (const [id, cs] of byFk) {
      const own = owner.get(id) ?? id.replace(/^fk:(.+)\.[^.]+$/, 'table:$1')
      // ponytail: multi-column FKs pair by edge order; exact pairing needs the fk's column order from the API
      const fkCols = cs.filter((c) => owner.get(c) === own)
      const refCols = cs.filter((c) => owner.get(c) !== own)
      refCols.forEach((ref, i) => {
        const fc = fkCols[i]
        const refTable = owner.get(ref)
        if (!fc || !refTable) return
        pk.add(ref)
        fk.add(fc)
        covered.add(own + '\n' + refTable)
        edges.push({ source: refTable, sourceHandle: `${colName(ref)}-s`, target: own, targetHandle: `${colName(fc)}-t` })
      })
    }
    for (const l of links) if (!covered.has(l.to + '\n' + l.from)) edges.push({ source: l.from, target: l.to })
    const src = new Set(edges.flatMap((e) => (e.sourceHandle ? [e.source + '|' + e.sourceHandle] : [])))
    const tgt = new Set(edges.flatMap((e) => (e.targetHandle ? [e.target + '|' + e.targetHandle] : [])))
    const list: TableData[] = [...tables].map(([id, names]) => {
      const cols = names.map((name) => ({
        name,
        pk: pk.has(`column:${tableName(id)}.${name}`),
        fk: fk.has(`column:${tableName(id)}.${name}`),
        src: src.has(`${id}|${name}-s`),
        tgt: tgt.has(`${id}|${name}-t`),
      }))
      return { id, total: names.length, cols: keysOnly ? cols.filter((c) => c.pk || c.fk) : cols, view: views.has(id) }
    })
    return { tables: list, links, edges }
  }, [q.data, showViews, keysOnly])

  useEffect(() => {
    let cancelled = false
    setLayoutError(null)
    elk
      .layout({
        id: 'root',
        layoutOptions: { 'elk.algorithm': 'layered', 'elk.direction': 'RIGHT', 'elk.spacing.nodeNode': '40', 'elk.layered.spacing.nodeNodeBetweenLayers': '100' },
        children: model.tables.map((t) => ({ id: t.id, width: NODE_W, height: HEAD_H + t.cols.length * ROW_H })),
        edges: model.links.map((l, i) => ({ id: `e${i}`, sources: [l.from], targets: [l.to] })),
      })
      .then((res) => {
        if (cancelled) return
        const p: Record<string, { x: number; y: number }> = {}
        for (const c of res.children ?? []) p[c.id] = { x: c.x ?? 0, y: c.y ?? 0 }
        setPos(p)
      })
      .catch((e) => !cancelled && setLayoutError(e instanceof Error ? e.message : String(e)))
    return () => {
      cancelled = true
    }
  }, [model])

  const nodes: TableNode[] = model.tables
    .filter((t) => pos[t.id])
    .map((t) => ({ id: t.id, type: 'table', position: pos[t.id], data: { ...t, id: tableName(t.id) } }))
  const edges: Edge[] = useMemo(() => model.edges.map((e, i) => ({ id: `e${i}`, ...e })), [model])

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Select value={profile} onValueChange={setProfile}>
          <SelectTrigger className="w-56" aria-label="Profile">
            <span className="text-muted-foreground text-xs">Profile</span>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All nodes</SelectItem>
            {profiles.map((p) => (
              <SelectItem key={p} value={p}>{p}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <ToggleGroup type="single" className={seg} value={keysOnly ? 'keys' : 'all'} onValueChange={(v) => v && setKeysOnly(v === 'keys')} aria-label="Columns">
          <ToggleGroupItem className={segItem} value="all">All columns</ToggleGroupItem>
          <ToggleGroupItem className={segItem} value="keys">Keys only</ToggleGroupItem>
        </ToggleGroup>
        <div className="flex items-center gap-1.5">
          <Switch id="show-views" size="sm" checked={showViews} onCheckedChange={setShowViews} />
          <Label htmlFor="show-views" className="text-xs whitespace-nowrap">Show views</Label>
        </div>
      </div>

      {q.error ? (
        <QueryError error={q.error} />
      ) : q.isLoading ? (
        <Skeleton className="h-[70vh] w-full" />
      ) : layoutError ? (
        <Alert variant="destructive">
          <AlertTitle>Diagram layout failed</AlertTitle>
          <AlertDescription>{layoutError}</AlertDescription>
        </Alert>
      ) : (
        <div className="relative h-[70vh] overflow-hidden rounded-xl border">
          <ReactFlow
            key={nodes.length}
            className="bg-canvas!"
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            fitView
            minZoom={0.1}
            proOptions={{ hideAttribution: true }}
            nodesConnectable={false}
            nodesDraggable={false}
          >
            <Background variant={BackgroundVariant.Dots} className="bg-canvas!" color="var(--canvas-dot)" size={1.6} gap={18} />
            <Controls showInteractive={false} className={controlsCls} />
          </ReactFlow>
          <div className="bg-card text-muted-foreground absolute bottom-3 left-14 z-10 flex items-center gap-3 rounded-lg border px-2.5 py-1.5 text-xs shadow-xs">
            <span className="flex items-center gap-1"><KeyRound className="text-warning size-3" /> primary key</span>
            <span className="flex items-center gap-1"><Link2 className="text-info size-3" /> foreign key</span>
          </div>
        </div>
      )}
    </div>
  )
}
