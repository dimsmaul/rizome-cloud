import { cn } from '@/lib/utils'

const dot: Record<string, string> = {
  table: 'bg-kind-table', column: 'bg-kind-column', index: 'bg-kind-index', function: 'bg-kind-function',
  view: 'bg-kind-view', trigger: 'bg-kind-trigger', extension: 'bg-kind-extension', type: 'bg-kind-type',
}

/** Outlined chip with a node-kind colour square. kind: table|column|index|function|view|trigger|extension|type (others get a neutral square). */
export function KindChip({ kind, className }: { kind: string; className?: string }) {
  return (
    <span className={cn('inline-flex h-5 items-center gap-1.5 rounded-md border bg-background px-1.5 text-xs font-normal text-muted-foreground', className)}>
      <span className={cn('size-2 rounded-[2px]', dot[kind] ?? 'bg-muted-foreground')} />
      {kind}
    </span>
  )
}
