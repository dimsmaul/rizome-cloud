import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Check, Copy } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { PageHeader } from '@/components/rz/PageHeader'
import { SectionCard } from '@/components/rz/SectionCard'
import { QueryError } from '@/components/shared'
import { ApiError, api, errorMessage, queryClient } from '@/lib/api'
import { useCan } from '@/lib/auth'

export interface GithubStatus {
  configured: boolean
  connected: boolean
  login: string | null
  scopes: string | null
  connected_by: string | null
  connected_at: string | null
}

/** GET /github. A 404 (backend without the endpoint yet) reads as "not configured". */
export function useGithub() {
  return useQuery({
    queryKey: ['github'],
    queryFn: () =>
      api.get<GithubStatus>('/github').catch((e) => {
        if (e instanceof ApiError && e.status === 404) return { configured: false, connected: false, login: null, scopes: null, connected_by: null, connected_at: null } as GithubStatus
        throw e
      }),
  })
}

function ago(s: string | null | undefined) {
  if (!s) return '—'
  const m = Math.max(0, Math.round((Date.now() - new Date(s).getTime()) / 60000))
  if (isNaN(m)) return s
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  if (m < 1440) return `${Math.floor(m / 60)} h ago`
  return `${Math.floor(m / 1440)} d ago`
}

const GithubMark = () => (
  <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden className="size-4">
    <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z" />
  </svg>
)

function CopyField({ value }: { value: string }) {
  const [done, setDone] = useState(false)
  return (
    <div className="flex items-center gap-2">
      <code className="bg-code min-w-0 flex-1 truncate rounded-md border px-2.5 py-1.5 font-mono text-xs">{value}</code>
      <Button
        type="button"
        variant="outline"
        size="icon"
        aria-label="Copy callback URL"
        onClick={() => {
          navigator.clipboard?.writeText(value)
          setDone(true)
          setTimeout(() => setDone(false), 1500)
        }}
      >
        {done ? <Check /> : <Copy />}
      </Button>
    </div>
  )
}

export default function SettingsPage() {
  const admin = useCan('admin')
  const gh = useGithub()
  const [params, setParams] = useSearchParams()
  const [confirm, setConfirm] = useState(false)

  useEffect(() => {
    const r = params.get('github')
    if (!r) return
    if (r === 'connected') toast.success('GitHub connected')
    else toast.error(params.get('message') || 'GitHub connection failed')
    queryClient.invalidateQueries({ queryKey: ['github'] })
    const next = new URLSearchParams(params)
    next.delete('github')
    next.delete('message')
    setParams(next, { replace: true })
  }, [params, setParams])

  const connect = useMutation({
    mutationFn: () => api.post<{ url: string }>('/github/connect'),
    onSuccess: (r) => {
      window.location.href = r.url
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const disconnect = useMutation({
    mutationFn: () => api.del('/github'),
    onSuccess: () => {
      toast.success('GitHub disconnected')
      setConfirm(false)
      queryClient.invalidateQueries({ queryKey: ['github'] })
    },
    onError: (e) => toast.error(errorMessage(e)),
  })

  if (!admin) {
    return (
      <>
        <PageHeader title="Settings" />
        <Alert>
          <AlertTitle>Admins only</AlertTitle>
          <AlertDescription>Only admins can change settings.</AlertDescription>
        </Alert>
      </>
    )
  }

  const g = gh.data
  return (
    <>
      <PageHeader title="Settings" description="Integrations for this Rizome Cloud server." />
      <SectionCard title="GitHub" className="max-w-2xl">
        {gh.error ? (
          <QueryError error={gh.error} />
        ) : !g ? (
          <Skeleton className="h-16 w-full" />
        ) : !g.configured ? (
          <div className="space-y-3 text-[13px]">
            <p className="text-muted-foreground">
              GitHub is not set up on this server. Create a GitHub OAuth App and give the server its credentials as{' '}
              <code className="font-mono text-xs text-foreground">RIZOME_GITHUB_CLIENT_ID</code> and{' '}
              <code className="font-mono text-xs text-foreground">RIZOME_GITHUB_CLIENT_SECRET</code>, then restart it.
            </p>
            <div className="space-y-1.5">
              <div className="text-muted-foreground text-xs">Authorization callback URL to register</div>
              <CopyField value={`${window.location.origin}/api/github/callback`} />
            </div>
            <p className="text-muted-foreground text-xs">
              Scope requested: <code className="font-mono text-foreground">repo</code>, needed to read private repositories.
            </p>
          </div>
        ) : !g.connected ? (
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="text-muted-foreground text-[13px]">Projects can then sync private repos without a personal access token.</p>
            <Button disabled={connect.isPending} onClick={() => connect.mutate()}>
              <GithubMark /> Connect GitHub
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-medium">
                <GithubMark /> <span className="font-mono">@{g.login}</span>
              </div>
              {g.scopes && (
                <div className="text-muted-foreground text-xs">
                  Scopes: <span className="font-mono text-foreground">{g.scopes}</span>
                </div>
              )}
              <div className="text-muted-foreground text-xs">
                connected by {g.connected_by ?? 'unknown'} · {ago(g.connected_at)}
              </div>
            </div>
            <Button variant="outline" onClick={() => setConfirm(true)}>
              Disconnect
            </Button>
          </div>
        )}
      </SectionCard>
      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Disconnect GitHub?</DialogTitle>
            <DialogDescription>Projects using the GitHub connection will fail to sync until it is reconnected.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(false)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={disconnect.isPending} onClick={() => disconnect.mutate()}>
              Disconnect
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
