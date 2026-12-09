import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, Bell, CheckCheck, CircleCheck, CircleX, GitCompareArrows, RefreshCw, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Skeleton } from '@/components/ui/skeleton'
import { QueryError } from '@/components/shared'
import { api, queryClient } from '@/lib/api'
import { cn } from '@/lib/utils'

type Notification = {
  id: number
  kind: string
  project_id: number | null
  target_id: number | null
  plan_id: number | null
  title: string
  body: string
  created_at: string
  read_at: string | null
}

type Tab = 'all' | 'unread' | 'approvals' | 'drift'

function ago(s: string): string {
  const m = Math.max(0, Math.floor((Date.now() - new Date(s).getTime()) / 60000))
  if (m < 1) return 'now'
  if (m < 60) return `${m} min`
  if (m < 1440) return `${Math.floor(m / 60)} h`
  return `${Math.floor(m / 1440)} d`
}

function KindIcon({ kind }: { kind: string }) {
  const cls = 'mt-0.5 size-4 shrink-0'
  if (kind === 'drift') return <GitCompareArrows className={cn(cls, 'text-destructive')} />
  if (kind === 'approval_needed') return <ShieldCheck className={cn(cls, 'text-warning')} />
  if (kind === 'apply_failed') return <CircleX className={cn(cls, 'text-destructive')} />
  if (kind === 'apply_done') return <CircleCheck className={cn(cls, 'text-success')} />
  if (kind === 'sync_failed') return <RefreshCw className={cn(cls, 'text-destructive')} />
  return <Bell className={cn(cls, 'text-muted-foreground')} />
}

export function NotificationsBell() {
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<Tab>('all')
  const navigate = useNavigate()

  const count = useQuery({
    queryKey: ['notifications', 'count'],
    queryFn: () => api.get<{ unread: number }>('/notifications/count'),
    refetchInterval: 30_000,
  })
  const list = useQuery({
    queryKey: ['notifications', 'list', tab === 'unread'],
    queryFn: () => api.get<Notification[]>(tab === 'unread' ? '/notifications?unread=1' : '/notifications'),
    enabled: open,
    refetchInterval: open ? 30_000 : false,
  })

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['notifications'] })
  const read = useMutation({ mutationFn: (id: number) => api.post(`/notifications/${id}/read`), onSettled: refresh })
  const readAll = useMutation({ mutationFn: () => api.post('/notifications/read-all'), onSettled: refresh })

  const unread = count.data?.unread ?? 0
  const items = (list.data ?? []).filter((n) =>
    tab === 'approvals' ? n.kind === 'approval_needed' : tab === 'drift' ? n.kind === 'drift' : true,
  )

  const go = (n: Notification) => {
    if (!n.read_at) read.mutate(n.id)
    const to = n.plan_id ? `/plans/${n.plan_id}` : n.target_id ? `/targets/${n.target_id}` : null
    setOpen(false)
    if (to) navigate(to)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label="Notifications">
          <Bell className="size-4" />
          {unread > 0 && <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-destructive" />}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[420px] gap-0 p-0">
        <div className="flex items-center justify-between px-4 pt-3">
          <div className="flex items-center gap-2 text-sm font-medium">
            Notifications
            {unread > 0 && <span className="rounded-md bg-brand-muted px-1.5 py-0.5 text-xs text-brand">{unread} new</span>}
          </div>
          <Button variant="ghost" size="sm" disabled={unread === 0 || readAll.isPending} onClick={() => readAll.mutate()}>
            <CheckCheck className="size-4" /> Mark all read
          </Button>
        </div>
        <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)} className="border-b px-4 py-3">
          <TabsList>
            <TabsTrigger value="all">All</TabsTrigger>
            <TabsTrigger value="unread">Unread</TabsTrigger>
            <TabsTrigger value="approvals">Approvals</TabsTrigger>
            <TabsTrigger value="drift">Drift</TabsTrigger>
          </TabsList>
        </Tabs>
        <div className="max-h-96 overflow-y-auto p-2">
          {list.isPending ? (
            <Skeleton className="h-16" />
          ) : list.error ? (
            <QueryError error={list.error} />
          ) : items.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {tab === 'unread' ? "You're all caught up." : 'No notifications.'}
            </p>
          ) : (
            items.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={() => go(n)}
                className={cn('flex w-full items-start gap-3 rounded-md px-3 py-2.5 text-left text-sm hover:bg-muted', !n.read_at && 'bg-muted/50')}
              >
                <KindIcon kind={n.kind} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate font-medium">{n.title}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{ago(n.created_at)}</span>
                  </div>
                  {n.body && <p className="line-clamp-2 text-xs text-muted-foreground">{n.body}</p>}
                </div>
                {!n.read_at && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-success" />}
              </button>
            ))
          )}
        </div>
        <div className="flex items-center justify-end border-t px-4 py-3 text-sm">
          <button
            type="button"
            className="inline-flex items-center gap-1 text-brand hover:underline"
            onClick={() => {
              setOpen(false)
              navigate('/audit')
            }}
          >
            View audit log <ArrowRight className="size-4" />
          </button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
