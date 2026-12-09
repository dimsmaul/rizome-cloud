import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { GitCompare } from 'lucide-react'
import { VersionDiffDialog } from '@/components/schema/VersionDiffDialog'
import { QueryError, fmtTime, shortHash } from '@/components/shared'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { api } from '@/lib/api'
import type { Registry, RegistryVersion } from '@/lib/types'
import { ProfileResolutionPanel } from './ProfileResolution'

// newest first: by created, then profile revision
function byNewest(a: RegistryVersion, b: RegistryVersion) {
  const t = (b.created ?? '').localeCompare(a.created ?? '')
  return t || Number(b.profile_revision) - Number(a.profile_revision)
}

const dash = <span className="text-muted-foreground">—</span>

function Unreachable({ error, label = 'unreachable' }: { error: string; label?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button">
          <Badge variant="destructive">{label}</Badge>
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-sm">{error}</TooltipContent>
    </Tooltip>
  )
}

export default function RegistryTab({ projectId, commit }: { projectId: number; commit: string }) {
  const [diff, setDiff] = useState<{ open: boolean; from?: string; to?: string }>({ open: false })
  const q = useQuery({
    queryKey: ['registry', projectId, commit],
    queryFn: () => api.get<Registry>(`/projects/${projectId}/registry`),
    staleTime: Infinity,
  })

  if (q.isLoading) return <Skeleton className="h-64 w-full" />
  if (q.error || !q.data) return <QueryError error={q.error} />

  const versions = [...(q.data.versions ?? [])].sort(byNewest)
  const profiles = q.data.profiles ?? []
  const targets = q.data.targets ?? []
  const byProfile = new Map<string, RegistryVersion[]>()
  for (const v of versions) byProfile.set(v.profile, [...(byProfile.get(v.profile) ?? []), v])
  const bySnapshot = new Map(versions.map((v) => [v.snapshot, v.name]))
  const openDiff = (to?: string, from?: string) => setDiff({ open: true, from, to })

  return (
    <div className="space-y-6">
      {profiles.some((p) => p.error) && (
        <div className="flex flex-wrap gap-2">
          {profiles.map((p) => p.error && <Unreachable key={p.name} error={p.error} label={`${p.name} · error`} />)}
        </div>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[420px_minmax(0,1fr)]">
      <section>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="font-semibold">Versions</h3>
          <Button size="sm" variant="outline" onClick={() => openDiff()}>
            <GitCompare /> Compare…
          </Button>
        </div>
        <div className="overflow-hidden rounded-lg border bg-card">
          <Table>
            <TableHeader className="bg-canvas [&_th]:h-9 [&_th]:font-mono [&_th]:text-[11px] [&_th]:font-normal [&_th]:uppercase [&_th]:text-muted-foreground">
              <TableRow>
                <TableHead>Version</TableHead>
                <TableHead>Commit</TableHead>
                <TableHead>Created</TableHead>
                <TableHead className="text-right">Nodes</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {versions.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="text-muted-foreground text-center">
                    No versions
                  </TableCell>
                </TableRow>
              )}
              {versions.map((v, vi) => {
                return (
                  <TableRow key={v.name} className="cursor-pointer" title="Compare with previous version" onClick={() => openDiff(v.name, versions.slice(vi + 1).find((p) => p.name.split('/')[0] === v.name.split('/')[0])?.name)}>
                    <TableCell className="font-mono text-xs">{v.name}</TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">{shortHash(v.commit).slice(0, 7)}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{v.created && !isNaN(Date.parse(v.created)) ? new Date(v.created).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : fmtTime(v.created)}</TableCell>
                    <TableCell className="text-right font-mono text-xs">{v.node_count}</TableCell>
                    <TableCell className="text-right">
                      {vi === 0 ? (
                        <Badge variant="outline" className="border-transparent bg-success-muted text-success">head</Badge>
                      ) : (
                        <Badge variant="outline" className="border-transparent bg-muted text-muted-foreground">released</Badge>
                      )}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      </section>

      <div className="space-y-6">
        <section>
          <div className="mb-3 flex min-h-8 flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold">Targets × versions</h3>
            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-muted-foreground/50" /> applied in past</span>
              <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-success" /> recorded now</span>
              <span className="flex items-center gap-1.5"><span className="size-2 rounded-full border" /> not applied</span>
            </div>
          </div>
          <div className="overflow-hidden rounded-lg border bg-card">
          {targets.length === 0 && <p className="p-4 text-center text-sm text-muted-foreground">No targets</p>}
          {[...byProfile].map(([profile, vs]) => {
            const rows = targets.filter((t) => t.profile === profile)
            const cols = [...vs].reverse()
            const idx = (name: string | null) => cols.findIndex((c) => c.name === name)
            if (rows.length === 0) return null
            return (
              <div key={profile} className="overflow-x-auto">
                <Table>
                  <TableHeader className="bg-canvas [&_th]:h-9 [&_th]:font-mono [&_th]:text-[11px] [&_th]:font-normal [&_th]:uppercase [&_th]:text-muted-foreground">
                    <TableRow>
                      <TableHead>Target × {profile}</TableHead>
                      {cols.map((c) => (
                        <TableHead key={c.name} className="text-left font-mono text-xs">{c.name.split('/').pop()}</TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={cols.length + 1} className="text-muted-foreground text-center">No targets</TableCell>
                      </TableRow>
                    )}
                    {rows.map((t) => {
                      const cur = idx(t.version)
                      return (
                        <TableRow key={t.id}>
                          <TableCell className="font-mono text-xs">{t.name}</TableCell>
                          {cols.map((c, i) => (
                            <TableCell key={c.name}>
                              {i === cur ? (
                                <span className="flex items-center gap-1.5 text-xs text-success">
                                  <span className="size-2 rounded-full bg-success" /> current
                                </span>
                              ) : cur >= 0 && i < cur ? (
                                <span className="block size-2 rounded-full bg-muted-foreground/50" />
                              ) : (
                                <span className="block size-2 rounded-full border" />
                              )}
                            </TableCell>
                          ))}
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </div>
            )
          })}
          </div>
        </section>
        <ProfileResolutionPanel projectId={projectId} commit={commit} profiles={profiles.map((p) => p.name)} />
      </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Deployment matrix</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Target</TableHead>
                <TableHead>Environment</TableHead>
                <TableHead>Profile</TableHead>
                <TableHead>Version</TableHead>
                <TableHead>Matches version</TableHead>
                <TableHead>Drift</TableHead>
                <TableHead>Pending</TableHead>
                <TableHead>Checked</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {targets.length === 0 && (
                <TableRow>
                  <TableCell colSpan={8} className="text-muted-foreground text-center">
                    No targets
                  </TableCell>
                </TableRow>
              )}
              {targets.map((t) => {
                const match = t.snapshot ? bySnapshot.get(t.snapshot) : undefined
                return (
                  <TableRow key={t.id}>
                    <TableCell>
                      <Link to={`/targets/${t.id}`} className="font-medium hover:underline">
                        {t.name}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">{t.environment}</Badge>
                    </TableCell>
                    <TableCell>{t.profile}</TableCell>
                    <TableCell>
                      {t.version ? (
                        <span className="font-mono text-xs">{t.version}</span>
                      ) : (
                        <span className="text-muted-foreground">
                          unversioned <span className="font-mono text-xs">{shortHash(t.snapshot)}</span>
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      {match ? <Badge variant="secondary">{match}</Badge> : <span className="text-muted-foreground">ad-hoc snapshot</span>}
                    </TableCell>
                    <TableCell>
                      {t.error ? (
                        <Unreachable error={t.error} />
                      ) : t.drift_count > 0 ? (
                        <Badge variant="destructive">{t.drift_count}</Badge>
                      ) : (
                        0
                      )}
                    </TableCell>
                    <TableCell>{t.error ? dash : t.pending_count}</TableCell>
                    <TableCell>{fmtTime(t.checked_at)}</TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <VersionDiffDialog
        projectId={projectId}
        versions={versions.map((v) => v.name)}
        initialFrom={diff.from}
        initialTo={diff.to}
        open={diff.open}
        onOpenChange={(open) => setDiff((d) => ({ ...d, open }))}
      />
    </div>
  )
}
