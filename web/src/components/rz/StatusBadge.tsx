import { Loader2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'

type Tone = 'success' | 'warning' | 'destructive' | 'info' | 'brand' | 'muted'

const toneClass: Record<Tone, string> = {
  success: 'bg-success-muted text-success',
  warning: 'bg-warning-muted text-warning',
  destructive: 'bg-destructive-muted text-destructive',
  info: 'bg-info-muted text-info',
  brand: 'bg-brand-muted text-brand',
  muted: 'bg-muted text-muted-foreground',
}
const dotClass: Record<Tone, string> = {
  success: 'bg-success',
  warning: 'bg-warning',
  destructive: 'bg-destructive',
  info: 'bg-info',
  brand: 'bg-brand',
  muted: 'bg-muted-foreground',
}

const tones: Record<string, Tone> = {
  // plan + deployment
  pending: 'muted', ready: 'brand', approved: 'brand', applying: 'info', applied: 'success',
  blocked: 'muted', refused: 'muted', failed: 'destructive', apply_failed: 'destructive',
  awaiting_approval: 'warning', forced: 'warning',
  // target health / sync
  in_sync: 'success', synced: 'success', ok: 'success', healthy: 'success', active: 'success',
  drift: 'destructive', error: 'destructive', unreachable: 'destructive', disabled: 'muted', unknown: 'muted',
}

/** Status pill with leading dot (spinner for "applying"). status: plan/deployment/health key, e.g. "apply_failed", "in_sync".
 *  label overrides the text (default: status with _ -> space). tone overrides the colour. */
export function StatusBadge({ status, label, tone, className }: { status: string; label?: React.ReactNode; tone?: Tone; className?: string }) {
  const t = tone ?? tones[status] ?? 'muted'
  return (
    <Badge variant="ghost" className={cn('h-5 gap-1.5 rounded-md px-1.5 text-[11px] font-medium hover:bg-inherit', toneClass[t], className)}>
      {status === 'applying' ? <Loader2 className="size-3! animate-spin" /> : <span className={cn('size-1.5 rounded-full', dotClass[t])} />}
      {label ?? status.replace(/_/g, ' ')}
    </Badge>
  )
}
