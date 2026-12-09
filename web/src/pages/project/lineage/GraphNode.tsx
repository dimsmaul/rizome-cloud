import { Handle, Position, type Node, type NodeProps } from '@xyflow/react'
import { Eye, FunctionSquare, ListTree, Puzzle, Table2, Columns3, Type, Zap, Box, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { KindChip } from '@/components/rz/KindChip'

export { KindChip }

// static class strings so Tailwind keeps them
const KIND_TEXT: Record<string, string> = {
  table: 'text-kind-table',
  column: 'text-kind-column',
  index: 'text-kind-index',
  function: 'text-kind-function',
  view: 'text-kind-view',
  trigger: 'text-kind-trigger',
  extension: 'text-kind-extension',
  type: 'text-kind-type',
}
const KIND_BAR: Record<string, string> = {
  table: 'border-l-kind-table',
  column: 'border-l-kind-column',
  index: 'border-l-kind-index',
  function: 'border-l-kind-function',
  view: 'border-l-kind-view',
  trigger: 'border-l-kind-trigger',
  extension: 'border-l-kind-extension',
  type: 'border-l-kind-type',
}
const KIND_ICON: Record<string, LucideIcon> = {
  table: Table2,
  column: Columns3,
  index: ListTree,
  function: FunctionSquare,
  view: Eye,
  trigger: Zap,
  extension: Puzzle,
  type: Type,
}

export type Mark = 'selected' | 'related' | 'dim' | 'none'
export type LineageData = { id: string; kind: string; feature: string; children: string[]; mark: Mark; match: boolean }
export type LineageNode = Node<LineageData, 'lineage'>

export const MAX_CHILDREN = 10

/** Theme the React Flow zoom/fit buttons (they default to light-dark(), which ignores our .dark class). */
export const controlsCls =
  '[--xy-controls-button-background-color:var(--card)] [--xy-controls-button-background-color-hover:var(--muted)] [--xy-controls-button-color:var(--foreground)] [--xy-controls-button-color-hover:var(--foreground)] [--xy-controls-button-border-color:var(--border)] [&_button]:fill-current'
const nameOf = (id: string) => id.slice(id.indexOf(':') + 1)

export function GraphNode({ data }: NodeProps<LineageNode>) {
  const Icon = KIND_ICON[data.kind] ?? Box
  return (
    <div
      className={cn(
        'bg-card flex h-10 w-44 items-center gap-2 rounded-md border border-l-[3px] px-2 shadow-xs transition-opacity',
        KIND_BAR[data.kind] ?? 'border-l-muted-foreground',
        data.mark === 'selected' && 'ring-brand ring-2',
        data.mark === 'dim' && 'opacity-30',
        data.match && 'ring-warning ring-2',
      )}
    >
      <Handle type="target" position={Position.Left} className="!opacity-0" />
      <Icon className={cn('size-3.5 shrink-0', KIND_TEXT[data.kind] ?? 'text-muted-foreground')} />
      <div className="min-w-0 leading-tight">
        <div className="truncate font-mono text-[11px] font-normal" title={data.id}>{nameOf(data.id)}</div>
        <div className="text-muted-foreground truncate text-[10px]">{data.kind}</div>
      </div>
      <Handle type="source" position={Position.Right} className="!opacity-0" />
    </div>
  )
}
