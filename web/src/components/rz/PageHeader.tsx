import { Link } from 'react-router-dom'
import { cn } from '@/lib/utils'

export type Crumb = { label: React.ReactNode; to?: string }

/** Page title row. title (20/600), description (13 muted), optional breadcrumbs above, actions on the right.
 *  icon/badges: optional nodes before/after the title (e.g. target icon, env chips). */
export function PageHeader({ title, description, breadcrumbs, actions, icon, badges, children, className }: {
  title: React.ReactNode
  description?: React.ReactNode
  breadcrumbs?: Crumb[]
  actions?: React.ReactNode
  icon?: React.ReactNode
  badges?: React.ReactNode
  children?: React.ReactNode // extra row under description (e.g. meta line)
  className?: string
}) {
  return (
    <div className={cn('mb-6', className)}>
      {breadcrumbs && breadcrumbs.length > 0 && (
        <nav aria-label="Breadcrumb" className="mb-2 flex items-center gap-1.5 text-[13px] text-muted-foreground">
          {breadcrumbs.map((c, i) => (
            <span key={i} className="flex items-center gap-1.5">
              {i > 0 && <span>/</span>}
              {c.to ? <Link to={c.to} className="hover:text-foreground">{c.label}</Link> : <span className="text-foreground">{c.label}</span>}
            </span>
          ))}
        </nav>
      )}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            {icon && <span className="text-muted-foreground [&>svg]:size-5">{icon}</span>}
            <h1 className="text-xl font-semibold leading-7 tracking-tight">{title}</h1>
            {badges}
          </div>
          {description && <div className="mt-1 text-[13px] text-muted-foreground">{description}</div>}
          {children}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
    </div>
  )
}
