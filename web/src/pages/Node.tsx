import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Waypoints } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { NodeCardView } from '@/components/schema/NodeCardView'
import { PageHeader } from '@/components/rz/PageHeader'
import { KindChip } from '@/components/rz/KindChip'
import { api } from '@/lib/api'
import type { NodeCard } from '@/lib/types'

/** /projects/:id/nodes/:node — full-page node card (node id URL-encoded). */
export default function NodePage() {
  const { id = '', node: nodeId = '' } = useParams() // already decoded by react-router
  // same key as NodeCardView, so this is one request
  const q = useQuery({
    queryKey: ['node', Number(id), nodeId],
    queryFn: () => api.get<NodeCard>(`/projects/${id}/nodes/${encodeURIComponent(nodeId)}`),
    staleTime: Infinity,
  })
  const c = q.data
  const n = c?.history?.length ?? 0
  const first = c?.history?.[0]?.changeset
  const chip = 'inline-flex h-5 items-center rounded-md border bg-secondary px-1.5 text-[11px] font-medium'
  return (
    <div>
      <PageHeader
        title={<span className="break-all">{nodeId.includes(':') ? nodeId.slice(nodeId.indexOf(':') + 1) : nodeId}</span>}
        actions={
          <Button asChild variant="outline">
            <Link to={`/projects/${id}?tab=lineage`}><Waypoints /> Show in Lineage</Link>
          </Button>
        }
      >
        {c && (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {c.kind && <KindChip kind={c.kind} />}
            {c.feature && <span className={chip}>{c.feature}</span>}
            {c.online && <span className={chip}>online</span>}
            {n > 0 && (
              <span className="text-muted-foreground text-[13px]">
                {first ? `since ${first} · ` : ''}
                {n} changeset{n === 1 ? '' : 's'}
              </span>
            )}
          </div>
        )}
      </PageHeader>
      <NodeCardView projectId={Number(id)} node={nodeId} />
    </div>
  )
}
