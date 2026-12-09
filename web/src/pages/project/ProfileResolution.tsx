import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Link } from 'react-router-dom'
import { EngineErrors, QueryError } from '@/components/shared'
import { KindChip } from '@/components/rz/KindChip'
import { Skeleton } from '@/components/ui/skeleton'
import { api } from '@/lib/api'
import type { ProfileResolution } from '@/lib/types'

// live shape: resolution is an object; entries are node ids or {node, reason}
type Item = string | { node?: string; reason?: string }
type Res = Record<string, unknown>

const SECTIONS = [
  ['shipped', 'Shipped'],
  ['left_out', 'Left out'],
  ['behavioural_left_out', 'Behavioural left out'],
  ['refused', 'Refused'],
] as const

function items(v: unknown): Item[] {
  if (Array.isArray(v)) return v as Item[]
  if (v && typeof v === 'object') return [v as Item]
  return v ? [String(v)] : []
}

const BAR: Record<(typeof SECTIONS)[number][0], string> = {
  shipped: 'bg-success',
  left_out: 'bg-muted-foreground',
  behavioural_left_out: 'bg-warning',
  refused: 'bg-destructive',
}

function ResolutionBody({ projectId, commit, name }: { projectId: number; commit: string; name: string }) {
  const q = useQuery({
    queryKey: ['profile-resolution', projectId, commit, name],
    queryFn: () => api.get<ProfileResolution>(`/projects/${projectId}/profiles/${encodeURIComponent(name)}/resolution`),
    staleTime: Infinity,
  })
  const res: Res = q.data?.resolution ?? {}
  if (q.isLoading) return <Skeleton className="h-40 w-full" />
  if (q.error) return <QueryError error={q.error} />
  if (!q.data) return null
  return (
    <div className="space-y-4 text-sm">
      <EngineErrors errors={q.data.errors} />
      {SECTIONS.map(([key, label]) => {
        const list = items(res[key])
        return (
          <div key={key}>
            <div className="flex items-center gap-2 font-medium">
              <span className={`h-4 w-0.5 rounded-full ${BAR[key]}`} />
              {label}
              <span className="rounded-md bg-muted px-1.5 text-xs font-normal text-muted-foreground">{list.length}</span>
            </div>
            <ul className="mt-2 max-h-60 space-y-1.5 overflow-y-auto">
              {list.map((it, i) => {
                const id = typeof it === 'string' ? it : it.node
                const reason = typeof it === 'object' ? it.reason : undefined
                const kind = id?.includes(':') ? id.slice(0, id.indexOf(':')) : undefined
                const name = kind && id ? id.slice(kind.length + 1) : id
                return (
                  <li key={i} className="flex items-center gap-2">
                    {kind && <KindChip kind={kind} />}
                    {id ? (
                      <Link to={`/projects/${projectId}/nodes/${encodeURIComponent(id)}`} className="font-mono text-[13px] hover:underline">
                        {name}
                      </Link>
                    ) : (
                      <span className="font-mono text-[13px]">{JSON.stringify(it)}</span>
                    )}
                    {reason && <span className="ml-auto text-xs text-muted-foreground">{reason}</span>}
                  </li>
                )
              })}
            </ul>
          </div>
        )
      })}
    </div>
  )
}

export function ProfileResolutionPanel({
  projectId,
  commit,
  profiles,
}: {
  projectId: number
  commit: string
  profiles: string[]
}) {
  const [sel, setSel] = useState<string>('')
  const name = sel || profiles[0]
  return (
    <section className="rounded-lg border bg-card p-5">
      <h3 className="font-semibold">Profile resolution</h3>
      <p className="mb-4 text-sm text-muted-foreground">What the profile ships, leaves out, and refuses.</p>
      {!name ? (
        <p className="text-sm text-muted-foreground">No profiles</p>
      ) : (
        <>
          <Select value={name} onValueChange={setSel}>
            <SelectTrigger aria-label="Profile" className="mb-5 w-56 font-sans text-[13px]">
              <span className="text-muted-foreground">Profile</span>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {profiles.map((p) => (
                <SelectItem key={p} value={p} className="font-sans text-[13px]">
                  {p}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <ResolutionBody projectId={projectId} commit={commit} name={name} />
        </>
      )}
    </section>
  )
}
