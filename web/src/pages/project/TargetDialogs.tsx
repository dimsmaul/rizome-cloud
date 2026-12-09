import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { toast } from 'sonner'
import { CircleAlert, CircleCheck, Link2, Lock, Plug, Trash2, X } from 'lucide-react'
import { api, errorMessage, queryClient } from '@/lib/api'
import type { Target, TargetInput, User } from '@/lib/types'
import { QueryError } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'

const ENVS = ['prod', 'staging', 'dev']

const refresh =(projectId: number) => queryClient.invalidateQueries({ queryKey: ['targets', projectId] })

/** Add (target undefined) or edit a target. Mount with a key so state resets per target. */
export function TargetFormDialog({
  projectId,
  profiles,
  target,
  onClose,
  onDelete,
}: {
  projectId: number
  profiles: string[]
  target?: Target
  onClose: () => void
  onDelete?: () => void // edit only: opens the delete confirmation
}) {
  const initialMinutes = String(target?.drift_interval_secs ? Math.round(target.drift_interval_secs / 60) : 15)
  const users = useQuery({ queryKey: ['users'], queryFn: () => api.get<User[]>('/users'), retry: false })
  const initialAppliers = (target?.appliers ?? []).map((a) => a.id)
  const [appliers, setAppliers] = useState<number[]>(initialAppliers)
  const emailOf = (id: number) => users.data?.find((u) => u.id === id)?.email ?? target?.appliers?.find((a) => a.id === id)?.email ?? `#${id}`
  const eligible = users.data?.filter((u) => u.role !== 'viewer' && !appliers.includes(u.id)) ?? []
  const test = useMutation({
    mutationFn: () => api.post<{ ok: boolean; server_major?: number; error?: string }>(`/targets/${target!.id}/test`),
  })
  const [f, setF] = useState({
    name: target?.name ?? '',
    environment: target?.environment ?? ENVS[0],
    url: '',
    profile: target?.profile ?? profiles[0] ?? '',
    require_approval: target?.require_approval ?? false,
    allow_force: target?.allow_force ?? false,
    trusted: target?.trusted ?? false,
    minutes: initialMinutes,
  })
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value })
  const save = useMutation({
    mutationFn: () => {
      const { url, minutes, trusted, ...rest } = f
      const body: TargetInput = { ...rest }
      // On edit, send trusted / interval only if the server sent them or the user changed them,
      // so a form default never overwrites a value the server did not report.
      if (!target || target.trusted !== undefined || trusted) body.trusted = trusted
      if (!target || target.drift_interval_secs !== undefined || minutes !== initialMinutes)
        body.drift_interval_secs = Math.max(1, Number(minutes) || 15) * 60
      if (url) body.url = url
      const saved = target ? api.patch<Target>(`/targets/${target.id}`, body) : api.post<Target>(`/projects/${projectId}/targets`, body)
      const changed = appliers.length !== initialAppliers.length || appliers.some((i) => !initialAppliers.includes(i))
      return changed ? saved.then(async (t) => (await api.put(`/targets/${t.id}/appliers`, { user_ids: appliers }), t)) : saved
    },
    onSuccess: () => {
      toast.success(target ? 'Target updated' : 'Target added')
      refresh(projectId)
      if (target) queryClient.invalidateQueries({ queryKey: ['target', target.id] })
      onClose()
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{target ? `Edit target · ${target.name}` : 'Add target'}</DialogTitle>
          <DialogDescription>{target ? 'Changes are written to the audit log. The credential is never included.' : 'A database this project is applied to.'}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            save.mutate()
          }}
        >
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="t-name">Name</Label>
              <Input id="t-name" required value={f.name} onChange={set('name')} className="font-mono" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="t-env">Environment</Label>
              <Select
                value={ENVS.includes(f.environment) ? f.environment : f.environment ? 'other' : ''}
                onValueChange={(v) => setF({ ...f, environment: v === 'other' ? (ENVS.includes(f.environment) ? '' : f.environment) : v })}
              >
                <SelectTrigger id="t-env" className="w-full">
                  <SelectValue placeholder="Select environment" />
                </SelectTrigger>
                <SelectContent>
                  {ENVS.map((e) => (
                    <SelectItem key={e} value={e}>
                      {e}
                    </SelectItem>
                  ))}
                  <SelectItem value="other">other</SelectItem>
                </SelectContent>
              </Select>
              {!ENVS.includes(f.environment) && (
                <Input required aria-label="Custom environment" value={f.environment} onChange={set('environment')} placeholder="environment name" />
              )}
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="t-url">Connection URL</Label>
            <div className="relative">
              {target ? <Lock className="text-muted-foreground absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2" /> : <Link2 className="text-muted-foreground absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2" />}
              <Input
                id="t-url"
                type="password"
                autoComplete="off"
                required={!target}
                value={f.url}
                onChange={set('url')}
                placeholder={target ? '•••••••• stored, encrypted · type to replace' : 'postgres://user:pass@host:5432/db'}
                className={`pr-20 pl-8 font-mono ${target ? 'placeholder:font-sans' : ''}`}
              />
              <span className="bg-muted text-muted-foreground pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 rounded px-1.5 py-0.5 text-[11px]">write-only</span>
            </div>
            <p className="text-muted-foreground text-xs">{target ? 'Never shown again. Leave empty to keep the stored credential.' : 'Encrypted at rest. Never shown again, never logged.'}</p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Profile</Label>
              <Select value={f.profile} onValueChange={(profile) => setF({ ...f, profile })}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Select profile" />
                </SelectTrigger>
                <SelectContent>
                  {profiles.map((p) => (
                    <SelectItem key={p} value={p}>
                      {p}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="t-min">Drift check every</Label>
              <Select value={f.minutes} onValueChange={(minutes) => setF({ ...f, minutes })}>
                <SelectTrigger id="t-min" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[...new Set(['1', '5', '15', '30', '60', f.minutes])].sort((a, b) => Number(a) - Number(b)).map((m) => (
                    <SelectItem key={m} value={m}>
                      {m} min
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          {target && (
            <div className="flex flex-wrap items-center gap-3">
              <Button type="button" variant="outline" size="sm" disabled={test.isPending} onClick={() => test.mutate()}>
                <Plug /> Test connection
              </Button>
              {test.data?.ok && (
                <span className="text-success inline-flex items-center gap-1.5 text-xs">
                  <CircleCheck className="size-3.5" /> Reachable · PostgreSQL {test.data.server_major}
                </span>
              )}
              {test.data && !test.data.ok && (
                <span className="text-destructive inline-flex items-center gap-1.5 text-xs">
                  <CircleAlert className="size-3.5" /> {test.data.error ?? 'connection failed'}
                </span>
              )}
              {test.error && <span className="text-destructive text-xs">{errorMessage(test.error)}</span>}
            </div>
          )}
          <div className="space-y-2 pt-1">
            <Label>Policies</Label>
            {(
              [
                ['require_approval', 'Plans need a second person who did not create them.'],
                ['allow_force', 'Admins may reset this target (dev only).'],
                ['trusted', 'Allow pull dry-run from this database.'],
              ] as const
            ).map(([k, hint]) => (
              <div key={k} className="flex items-center justify-between gap-4 rounded-lg border px-3 py-2.5">
                <Label htmlFor={`t-${k}`} className="flex-col items-start gap-0.5">
                  <span className="font-mono text-sm font-medium">{k}</span>
                  <span className="text-muted-foreground text-xs font-normal">{hint}</span>
                </Label>
                <Switch id={`t-${k}`} checked={f[k]} onCheckedChange={(v) => setF({ ...f, [k]: v })} />
              </div>
            ))}
          </div>
          <div className="space-y-1.5">
            <Label>Appliers</Label>
            <div className="flex min-h-10 flex-wrap items-center gap-1.5 rounded-lg border px-2 py-1.5">
              {appliers.map((id) => (
                <span key={id} className="bg-background inline-flex items-center gap-1.5 rounded-full border py-0.5 pr-1.5 pl-0.5 text-xs">
                  <span className="bg-brand-muted text-brand flex size-5 items-center justify-center rounded-full text-[9px] font-semibold uppercase">{emailOf(id).slice(0, 2)}</span>
                  {emailOf(id).split('@')[0]}
                  <button type="button" aria-label={`Remove ${emailOf(id)}`} className="text-muted-foreground hover:text-foreground" onClick={() => setAppliers(appliers.filter((i) => i !== id))}>
                    <X className="size-3" />
                  </button>
                </span>
              ))}
              <Select value="" onValueChange={(v) => setAppliers([...appliers, Number(v)])}>
                <SelectTrigger className="text-muted-foreground h-6 flex-1 border-0 bg-transparent px-1 text-xs shadow-none focus-visible:ring-0 dark:bg-transparent [&>svg]:hidden" aria-label="Add applier">
                  <SelectValue placeholder="Add user…" />
                </SelectTrigger>
                <SelectContent>
                  {eligible.map((u) => (
                    <SelectItem key={u.id} value={String(u.id)}>
                      {u.email}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <p className="text-muted-foreground text-xs">Who may apply plans to this target. Admins always can.</p>
          </div>
          <DialogFooter className="mx-0 mb-0 border-t-0 bg-transparent p-0 pt-2 sm:items-center">
            {target && onDelete && (
              <Button type="button" variant="ghost" className="text-destructive hover:text-destructive mr-auto" onClick={onDelete}>
                <Trash2 /> Delete target
              </Button>
            )}
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? 'Saving…' : target ? 'Save target' : 'Add target'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

export function DeleteTargetDialog({ projectId, target, onClose }: { projectId: number; target: Target; onClose: () => void }) {
  const del = useMutation({
    mutationFn: () => api.del(`/targets/${target.id}`),
    onSuccess: () => {
      toast.success(`Target ${target.name} deleted`)
      refresh(projectId)
      onClose()
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete target {target.name}?</DialogTitle>
          <DialogDescription>This removes the target and its plans from Rizome Cloud. The database itself is not touched.</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="destructive" disabled={del.isPending} onClick={() => del.mutate()}>
            Delete
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function AppliersDialog({ projectId, target, onClose }: { projectId: number; target: Target; onClose: () => void }) {
  const users = useQuery({ queryKey: ['users'], queryFn: () => api.get<User[]>('/users') })
  const [ids, setIds] = useState(() => new Set((target.appliers ?? []).map((a) => a.id)))
  const save = useMutation({
    mutationFn: () => api.put('/targets/' + target.id + '/appliers', { user_ids: [...ids] }),
    onSuccess: () => {
      toast.success('Appliers updated')
      refresh(projectId)
      onClose()
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const eligible = users.data?.filter((u) => u.role !== 'viewer') ?? []
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Appliers for {target.name}</DialogTitle>
          <DialogDescription>Users who may apply plans to this target. Admins can always apply.</DialogDescription>
        </DialogHeader>
        <QueryError error={users.error} />
        <div className="space-y-2">
          {eligible.map((u) => (
            <div key={u.id} className="flex items-center gap-2">
              <Checkbox
                id={`u-${u.id}`}
                checked={ids.has(u.id)}
                onCheckedChange={(v) => setIds((s) => (v ? new Set(s).add(u.id) : new Set([...s].filter((i) => i !== u.id))))}
              />
              <Label htmlFor={`u-${u.id}`}>
                {u.email} <span className="text-muted-foreground text-xs">({u.role})</span>
              </Label>
            </div>
          ))}
          {users.data && !eligible.length && <p className="text-muted-foreground text-sm">No operators or admins.</p>}
        </div>
        <DialogFooter>
          <Button disabled={save.isPending} onClick={() => save.mutate()}>
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
