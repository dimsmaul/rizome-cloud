import { useState } from 'react'
import { ListFilter } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent } from '@/components/ui/collapsible'
import { cn } from '@/lib/utils'

/** Filter button (with active count) that toggles a collapsible panel holding the filter controls (children).
 *  Render <FilterButton/> inside PageHeader actions via `trigger`, or use the default: trigger is rendered inline above the panel.
 *  Usage: <FilterBar activeCount={n} onClear={...} actions={<Button>Export CSV</Button>}>…inputs…</FilterBar> */
export function FilterBar({ activeCount = 0, onClear, actions, defaultOpen, children, className }: {
  activeCount?: number
  onClear?: () => void
  actions?: React.ReactNode // rendered next to the Filter button
  defaultOpen?: boolean
  children: React.ReactNode
  className?: string
}) {
  const [open, setOpen] = useState(defaultOpen ?? activeCount > 0)
  return (
    <Collapsible open={open} onOpenChange={setOpen} className={className}>
      <div className="mb-3 flex items-center justify-end gap-2">
        <Button variant="outline" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          <ListFilter className="size-4" />
          Filter
          {activeCount > 0 && <span className="ml-0.5 rounded-full bg-brand-muted px-1.5 text-[11px] font-medium text-brand">{activeCount}</span>}
        </Button>
        {actions}
      </div>
      <CollapsibleContent>
        <div className={cn('mb-4 flex flex-wrap items-end gap-3 rounded-lg border bg-card p-3')}>
          {children}
          {onClear && activeCount > 0 && <Button variant="ghost" size="sm" onClick={onClear}>Clear filters</Button>}
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}
