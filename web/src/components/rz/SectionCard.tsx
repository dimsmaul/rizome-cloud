import { cn } from '@/lib/utils'

/** Bordered card with a 14/600 title row (title, optional count chip, optional action on the right). Body is flush unless padded. */
export function SectionCard({ title, count, action, padded = true, children, className }: {
  title?: React.ReactNode
  count?: React.ReactNode
  action?: React.ReactNode
  padded?: boolean // false for tables (flush body)
  children?: React.ReactNode
  className?: string
}) {
  return (
    <section className={cn('overflow-hidden rounded-lg border bg-card text-card-foreground', className)}>
      {(title || action) && (
        <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            {title}
            {count != null && <span className="rounded-md bg-muted px-1.5 text-xs font-medium text-muted-foreground">{count}</span>}
          </h2>
          {action}
        </div>
      )}
      <div className={cn(padded && 'p-4')}>{children}</div>
    </section>
  )
}
