import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { ApiError, errorMessage } from '@/lib/api'
import type { Err, PlanStatus } from '@/lib/types'

/** "2026-12-09 14:03" in local time, or "—". */
export function fmtTime(s: string | null | undefined): string {
  if (!s) return '—'
  const d = new Date(s)
  return isNaN(d.getTime()) ? s : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

export function shortHash(s: string | null | undefined): string {
  return s ? s.slice(0, 10) : '—'
}

/** Page title row with optional actions on the right. */
export function PageHeader({ title, subtitle, children }: { title: React.ReactNode; subtitle?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {subtitle && <div className="text-muted-foreground mt-1 text-sm">{subtitle}</div>}
      </div>
      {children && <div className="flex items-center gap-2">{children}</div>}
    </div>
  )
}

/** Shows a thrown error (query/mutation) as a destructive alert. */
export function QueryError({ error }: { error: unknown }) {
  if (!error) return null
  // engine errors (code, file:line, fix) carried on the API error body
  if (error instanceof ApiError && error.errors?.length) return <EngineErrors errors={error.errors} title={error.message} />
  return (
    <Alert variant="destructive">
      <AlertTitle>Request failed</AlertTitle>
      <AlertDescription>{errorMessage(error)}</AlertDescription>
    </Alert>
  )
}

/** Rizome engine errors: code, file:line, message, fix. */
export function EngineErrors({ errors, title = 'Errors' }: { errors: Err[] | null | undefined; title?: string }) {
  if (!errors?.length) return null
  return (
    <Alert variant="destructive">
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        <ul className="mt-1 space-y-2">
          {errors.map((e, i) => (
            <li key={i}>
              <span className="font-mono text-xs font-semibold">{e.code}</span>
              {e.pos?.file && (
                <span className="text-muted-foreground ml-2 font-mono text-xs">
                  {e.pos.file}
                  {e.pos.line ? `:${e.pos.line}` : ''}
                </span>
              )}
              {e.node && <span className="ml-2 font-mono text-xs">{e.node}</span>}
              <div>{e.message}</div>
              {e.fix && <div className="text-muted-foreground text-xs">fix: {e.fix}</div>}
            </li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  )
}

const statusVariant: Record<PlanStatus, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  pending: 'outline',
  ready: 'secondary',
  blocked: 'destructive',
  failed: 'destructive',
  approved: 'default',
  applying: 'outline',
  applied: 'default',
  apply_failed: 'destructive',
}

export function PlanStatusBadge({ status }: { status: PlanStatus }) {
  return <Badge variant={statusVariant[status] ?? 'outline'}>{status.replace('_', ' ')}</Badge>
}
