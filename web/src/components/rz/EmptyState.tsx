import { cn } from '@/lib/utils'

/** Centered empty/zero state: icon (lucide element), title, text, optional action (e.g. a Button). */
export function EmptyState({ icon, title, text, action, className }: { icon?: React.ReactNode; title: React.ReactNode; text?: React.ReactNode; action?: React.ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col items-center justify-center gap-1 px-6 py-12 text-center', className)}>
      {icon && <div className="mb-2 flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground [&>svg]:size-5">{icon}</div>}
      <div className="text-sm font-semibold">{title}</div>
      {text && <div className="max-w-sm text-[13px] text-muted-foreground">{text}</div>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  )
}
