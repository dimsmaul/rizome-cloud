import { useQuery } from '@tanstack/react-query'
import { ChevronRight, Copy, ExternalLink } from 'lucide-react'
import { toast } from 'sonner'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { KindChip } from '@/components/rz/KindChip'
import { StatusBadge } from '@/components/rz/StatusBadge'
import { QueryError, shortHash } from '@/components/shared'
import { ApiError, api } from '@/lib/api'
import type { NodeCard } from '@/lib/types'

/** GET /projects/:id/nodes/:node/targets */
interface NodeTarget {
  target_id: number
  name: string
  environment?: string
  hash?: string
  status: 'in sync' | 'differs' | 'missing' | 'unreachable'
}

const TARGET_TONE = { 'in sync': 'success', differs: 'warning', missing: 'destructive', unreachable: 'muted' } as const
const CHANGE_TONE: Record<string, 'success' | 'warning' | 'destructive' | 'muted'> = {
  created: 'success', added: 'success', altered: 'warning', changed: 'warning', dropped: 'destructive', removed: 'destructive',
}

function copy(value: string) {
  navigator.clipboard.writeText(value).then(() => toast.success('Copied'), () => toast.error('Could not copy'))
}

function SectionCard({ title, count, children }: { title: string; count?: number; children: React.ReactNode }) {
  return (
    <section className="bg-card rounded-lg border p-4">
      <h2 className="mb-3 flex items-center justify-between text-sm font-semibold">
        {title}
        {count != null && <span className="text-muted-foreground text-xs font-medium">{count}</span>}
      </h2>
      {children}
    </section>
  )
}

function Hash({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0">
        <div className="text-muted-foreground text-xs">{label}</div>
        <div className="mt-1 font-mono text-xs break-all">{value}</div>
      </div>
      <Button type="button" variant="ghost" size="icon-xs" className="text-muted-foreground" aria-label={`Copy ${label.toLowerCase()}`} onClick={() => copy(value)}>
        <Copy />
      </Button>
    </div>
  )
}

function NodeList({ title, ids, onPick }: { title: string; ids: string[] | null | undefined; onPick: (id: string) => void }) {
  const list = ids ?? []
  return (
    <SectionCard title={title} count={list.length}>
      {list.length === 0 ? (
        <p className="text-muted-foreground text-sm">None.</p>
      ) : (
        <div className="-mx-1.5 space-y-0.5">
          {list.map((id) => {
            const [kind, ...rest] = id.split(':')
            const name = rest.length ? rest.join(':') : id
            return (
              <button
                key={id}
                type="button"
                onClick={() => onPick(id)}
                className="hover:bg-muted flex w-full items-center gap-2 rounded-md px-1.5 py-1.5 text-left text-sm"
              >
                {rest.length > 0 && <KindChip kind={kind} />}
                <span className="min-w-0 flex-1 truncate font-mono text-[13px]">{name}</span>
                <ChevronRight className="text-muted-foreground size-4 shrink-0" />
              </button>
            )
          })}
        </div>
      )}
    </SectionCard>
  )
}

function OnTargets({ projectId, node }: { projectId: number; node: string }) {
  const q = useQuery({
    queryKey: ['node-targets', projectId, node],
    queryFn: () => api.get<NodeTarget[]>(`/projects/${projectId}/nodes/${encodeURIComponent(node)}/targets`),
    retry: false,
  })
  if (q.isPending) return <Skeleton className="h-24 w-full" />
  if (q.isError) {
    if (q.error instanceof ApiError && q.error.status === 404) return null // endpoint not available yet
    return <QueryError error={q.error} />
  }
  const rows = q.data ?? []
  return (
    <section>
      <h2 className="mb-2 text-sm font-semibold">On targets</h2>
      <div className="overflow-hidden rounded-lg border bg-card">
        {rows.length === 0 ? (
          <p className="text-muted-foreground p-4 text-sm">No targets.</p>
        ) : (
          <Table>
            <TableHeader className="bg-muted/50 [&_th]:text-muted-foreground [&_th]:text-xs [&_th]:font-normal [&_th]:tracking-wide [&_th]:uppercase">
              <TableRow>
                <TableHead>Target</TableHead>
                <TableHead>Hash there</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((t) => (
                <TableRow key={t.target_id}>
                  <TableCell className="font-mono text-[13px]">{t.name}</TableCell>
                  <TableCell className="text-muted-foreground font-mono text-xs">{shortHash(t.hash).slice(0, 6)}</TableCell>
                  <TableCell className="text-right">
                    <StatusBadge status={t.status} tone={TARGET_TONE[t.status] ?? 'muted'} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
    </section>
  )
}

/** Node card for one schema node; used in the Lineage side sheet and on the node page. */
export function NodeCardView({ projectId, node, onSelectNode }: { projectId: number; node: string; onSelectNode?: (id: string) => void }) {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const q = useQuery({
    queryKey: ['node', projectId, node],
    queryFn: () => api.get<NodeCard>(`/projects/${projectId}/nodes/${encodeURIComponent(node)}`),
    staleTime: Infinity, // nodes change only on sync
  })

  const pagePath = (id: string) => `/projects/${projectId}/nodes/${encodeURIComponent(id)}`
  const pick = (id: string) => (onSelectNode ? onSelectNode(id) : navigate(pagePath(id)))

  if (q.isPending) return <Skeleton className="h-64 w-full" />
  if (q.isError) {
    if (q.error instanceof ApiError && q.error.code === 'UNKNOWN_NODE') {
      return (
        <Alert>
          <AlertTitle>Node not in the current schema (removed, no recorded history)</AlertTitle>
        </Alert>
      )
    }
    return <QueryError error={q.error} />
  }
  const c = q.data
  const history = [...(c.history ?? [])].reverse() // oldest first from the API; show newest first
  const onPage = pathname === pagePath(c.node)
  const removed = !!c.removed
  const defTitle = `Definition${c.pos?.file ? ` · ${c.pos.file}${c.pos.line ? `:${c.pos.line}` : ''}` : ''}`

  return (
    <div className="@container space-y-5">
      {removed && (
        <Alert variant="destructive">
          <AlertTitle>This node was removed from the schema</AlertTitle>
        </Alert>
      )}
      {!onPage && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            {c.kind && <KindChip kind={c.kind} />}
            <span className="font-mono text-sm break-all">{c.node}</span>
            {c.feature && <Badge variant="secondary">{c.feature}</Badge>}
            {c.own_feature && c.own_feature !== c.feature && <Badge variant="outline">own: {c.own_feature}</Badge>}
            {c.online && <Badge variant="outline">online</Badge>}
          </div>
          <Link to={pagePath(c.node)} className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 text-xs underline">
            Open full page <ExternalLink className="size-3" />
          </Link>
        </div>
      )}

      <div className="grid items-start gap-4 @2xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-4 @2xl:order-2">
          {(c.hash || c.interface_hash) && (
            <SectionCard title="Hashes">
              <div className="space-y-3">
                {c.hash && <Hash label="Migration hash" value={c.hash} />}
                {c.interface_hash && <Hash label="Interface hash" value={c.interface_hash} />}
              </div>
            </SectionCard>
          )}
          {!removed && (
            <>
              <NodeList title="Uses" ids={c.uses} onPick={pick} />
              <NodeList title="Used by" ids={c.used_by} onPick={pick} />
              {c.declared_uses && c.declared_uses.length > 0 && <NodeList title="Declared uses" ids={c.declared_uses} onPick={pick} />}
            </>
          )}
          <OnTargets projectId={projectId} node={c.node} />
        </div>

        <div className="min-w-0 space-y-5 @2xl:order-1">
          {c.sql != null && (
            <section className="overflow-hidden rounded-lg border bg-card">
              <div className="flex items-center justify-between border-b px-3 py-1.5">
                <span className="text-muted-foreground font-mono text-xs">{defTitle}</span>
                <div className="flex items-center">
                  <Button type="button" variant="ghost" size="icon-xs" className="text-muted-foreground" aria-label="Copy definition" onClick={() => copy(c.sql)}>
                    <Copy />
                  </Button>
                  {!onPage && (
                    <Button asChild variant="ghost" size="icon-xs" className="text-muted-foreground">
                      <Link to={pagePath(c.node)} aria-label="Open full page">
                        <ExternalLink />
                      </Link>
                    </Button>
                  )}
                </div>
              </div>
              <pre className="bg-code max-h-80 overflow-auto py-3 font-mono text-xs leading-[18px]">
                {(c.sql || '—').split('\n').map((line, i) => (
                  <div key={i} className="flex px-3">
                    <span className="text-muted-foreground w-7 shrink-0 pr-3 text-right select-none">{i + 1}</span>
                    <span className="whitespace-pre">{line || ' '}</span>
                  </div>
                ))}
              </pre>
            </section>
          )}

          <section>
            <h2 className="mb-2 flex items-center gap-2 text-base font-semibold">
              Changeset history
              <span className="bg-muted text-muted-foreground rounded-md px-1.5 text-xs font-medium">{history.length}</span>
            </h2>
            {history.length === 0 ? (
              <p className="text-muted-foreground text-sm">No history.</p>
            ) : (
              <div className="overflow-hidden rounded-lg border bg-card">
                <Table>
                  <TableHeader className="bg-muted/50 [&_th]:text-muted-foreground [&_th]:text-xs [&_th]:font-normal [&_th]:tracking-wide [&_th]:uppercase">
                    <TableRow>
                      <TableHead>Changeset</TableHead>
                      <TableHead>Change</TableHead>
                      <TableHead>Hash</TableHead>
                      <TableHead className="text-right">Date</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {history.map((h, i) => (
                      <TableRow key={i}>
                        <TableCell className="align-top">
                          <span className="font-mono text-[13px]">{h.changeset}</span>
                          {h.changeset === c.current_changeset && <Badge variant="outline" className="text-muted-foreground ml-2">current</Badge>}
                          {h.feature && <div className="text-muted-foreground text-xs whitespace-normal">{h.feature}</div>}
                        </TableCell>
                        <TableCell>
                          {h.change ? <StatusBadge status={h.change} tone={CHANGE_TONE[h.change] ?? 'muted'} label={h.change} className="[&>span]:hidden" /> : '—'}
                        </TableCell>
                        <TableCell className="text-muted-foreground font-mono text-xs">
                          {shortHash(h.base === '-' ? '' : h.base)} → {shortHash(h.new)}
                        </TableCell>
                        <TableCell className="text-muted-foreground text-right text-xs">{h.created ?? '—'}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}
