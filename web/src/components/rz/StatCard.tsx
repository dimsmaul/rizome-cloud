import { cn } from '@/lib/utils'

/** KPI tile: small label + icon on top, big value (mono optional), small hint below.
 *  valueClassName e.g. "text-destructive" / "text-warning". */
export function StatCard({ label, value, hint, icon, mono, valueClassName, className }: {
  label: React.ReactNode
  value: React.ReactNode
  hint?: React.ReactNode
  icon?: React.ReactNode
  mono?: boolean
  valueClassName?: string
  className?: string
}) {
  return (
    <div className={cn('rounded-lg border bg-card p-4 text-card-foreground', className)}>
      <div className="flex items-center justify-between text-[13px] text-muted-foreground">
        <span>{label}</span>
        {icon && <span className="text-muted-foreground [&>svg]:size-4">{icon}</span>}
      </div>
      <div className="mt-1.5 flex items-baseline gap-2">
        <span className={cn('text-2xl font-semibold leading-8 tracking-tight', mono && 'font-mono', valueClassName)}>{value}</span>
        {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
      </div>
    </div>
  )
}
