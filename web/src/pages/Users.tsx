import { useState } from 'react'
import { useMutation, useQueries, useQuery } from '@tanstack/react-query'
import { Ban, CircleCheck, Copy, Eye, KeyRound, MoreHorizontal, Rocket, Search, Trash2, UserCog, UserPlus } from 'lucide-react'
import { toast } from 'sonner'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { QueryError, fmtTime } from '@/components/shared'
import { PageHeader } from '@/components/rz/PageHeader'
import { StatusBadge } from '@/components/rz/StatusBadge'
import { api, errorMessage, queryClient } from '@/lib/api'
import { useCan, useMe } from '@/lib/auth'
import type { Project, Role, Target, User } from '@/lib/types'

interface UserRow extends User {
  name?: string | null
  status?: 'active' | 'disabled'
  last_seen_at?: string | null
}
interface UserTarget {
  id: number
  name: string
  project_id: number
  project_name: string
  environment: string
}

const roleInfo: Record<Role, string> = {
  admin: 'Manages users, projects and targets (including credentials and policies).',
  operator: 'Plans and applies to allowed targets; approves plans for targets that need approval.',
  viewer: 'Read-only: sees projects, targets, status, drift, plans and the audit log.',
}

const tableBox =
  'overflow-hidden rounded-lg border [&_tr:last-child]:border-0'

const roleIcon: Record<Role, typeof UserCog> = { admin: UserCog, operator: Rocket, viewer: Eye }

function ago(s: string | null | undefined) {
  if (!s) return '—'
  const m = Math.round((Date.now() - new Date(s).getTime()) / 60000)
  if (isNaN(m)) return s
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  if (m < 1440) return `${Math.floor(m / 60)} h ago`
  if (m < 43200) return `${Math.floor(m / 1440)} d ago`
  return fmtTime(s)
}

const refresh =() => queryClient.invalidateQueries({ queryKey: ['users'] })

export default function UsersPage() {
  const isAdmin = useCan('admin')
  const me = useMe()
  const users = useQuery({ queryKey: ['users'], queryFn: () => api.get<UserRow[]>('/users'), enabled: isAdmin })
  const [editing, setEditing] = useState<UserRow | null>(null)
  const [removing, setRemoving] = useState<UserRow | null>(null)
  const [resetUrl, setResetUrl] = useState<string | null>(null)
  const [resetExp, setResetExp] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [roleF, setRoleF] = useState('all')
  const [statusF, setStatusF] = useState('all')
  const tqs = useQueries({
    queries: (isAdmin ? (users.data ?? []) : []).map((u) => ({
      queryKey: ['users', u.id, 'targets'],
      queryFn: () => api.get<UserTarget[]>(`/users/${u.id}/targets`),
    })),
  })
  const tmap = new Map((users.data ?? []).map((u, i) => [u.id, tqs[i]?.data]))
  const shown = (users.data ?? []).filter(
    (u) =>
      (roleF === 'all' || u.role === roleF) &&
      (statusF === 'all' || (u.status ?? 'active') === statusF) &&
      `${u.name ?? ''} ${u.email}`.toLowerCase().includes(q.trim().toLowerCase()),
  )
  const initials = (u: UserRow) =>
    (u.name ? u.name.split(/\s+/).slice(0, 2).map((s) => s[0]).join('') : u.email.slice(0, 2)).toUpperCase()

  const patch = useMutation({
    mutationFn: ({ u, disabled }: { u: UserRow; disabled: boolean }) => api.patch(`/users/${u.id}`, { disabled }),
    onSuccess: (_, { u, disabled }) => {
      toast.success(`${u.email} ${disabled ? 'disabled' : 'enabled'}`)
      refresh()
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const reset = useMutation({
    mutationFn: (u: UserRow) => api.post<{ url: string; expires_at?: string }>(`/users/${u.id}/reset-link`),
    onSuccess: (r) => {
      setResetUrl(r.url)
      setResetExp(r.expires_at ?? null)
    },
    onError: (e) => toast.error(errorMessage(e)),
  })
  const remove = useMutation({
    mutationFn: (u: UserRow) => api.del(`/users/${u.id}`),
    onSuccess: (_, u) => {
      toast.success(`Removed ${u.email}`)
      setRemoving(null)
      setEditing(null)
      refresh()
    },
    onError: (e) => toast.error(errorMessage(e)),
  })

  if (!isAdmin) {
    return (
      <>
        <PageHeader title="Users" />
        <Alert>
          <AlertTitle>Admins only</AlertTitle>
          <AlertDescription>Only admins can manage users.</AlertDescription>
        </Alert>
      </>
    )
  }

  return (
    <>
      <PageHeader
        title="Users"
        description={`${users.data?.length ?? 0} people · roles apply to the whole organisation; appliers are set per target.`}
        actions={<InviteDialog />}
      />
      {users.error && <QueryError error={users.error} />}
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        {(['admin', 'operator', 'viewer'] as Role[]).map((r) => {
          const Icon = roleIcon[r]
          return (
          <div key={r} className="rounded-lg border p-4">
            <div className="flex items-center gap-2 text-sm font-medium capitalize">
              <Icon className="text-muted-foreground size-4" /> {r} <Badge variant="secondary">{users.data?.filter((u) => u.role === r).length ?? 0}</Badge>
            </div>
            <p className="text-muted-foreground mt-2 text-xs">{roleInfo[r]}</p>
          </div>
          )
        })}
      </div>
      <div className="mb-4 flex flex-wrap gap-2">
        <div className="relative">
          <Search className="text-muted-foreground absolute top-1/2 left-3 size-4 -translate-y-1/2" />
          <Input className="w-72 pl-9" placeholder="Search name or e-mail…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Select value={roleF} onValueChange={setRoleF}>
          <SelectTrigger className="w-36" aria-label="Role filter">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All roles</SelectItem>
            {(['admin', 'operator', 'viewer'] as Role[]).map((r) => (
              <SelectItem key={r} value={r}>
                {r}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={statusF} onValueChange={setStatusF}>
          <SelectTrigger className="w-36" aria-label="Status filter">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Any status</SelectItem>
            <SelectItem value="active">active</SelectItem>
            <SelectItem value="disabled">disabled</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {users.isPending ? (
        <Skeleton className="h-32 w-full" />
      ) : (
        <div className={tableBox}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>User</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Applier on</TableHead>
              <TableHead>Last login</TableHead>
              <TableHead className="w-10" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((u) => {
              const self = u.id === me.data?.id
              const disabled = u.status === 'disabled'
              return (
                <TableRow key={u.id}>
                  <TableCell>
                    <div className="flex items-center gap-3">
                      <Avatar>
                        <AvatarFallback className="bg-brand-muted text-brand text-xs font-medium">{initials(u)}</AvatarFallback>
                      </Avatar>
                      <div>
                        <div className="font-medium">{u.name || u.email}</div>
                        {u.name && <div className="text-muted-foreground text-xs">{u.email}</div>}
                      </div>
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge variant={u.role === 'admin' ? 'default' : 'outline'}>{u.role}</Badge>
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={u.status ?? 'active'} />
                  </TableCell>
                  <TableCell>
                    {u.role === 'admin' ? (
                      <Badge variant="outline" className="font-mono">
                        all targets
                      </Badge>
                    ) : (tmap.get(u.id) ?? []).length ? (
                      <div className="flex flex-wrap gap-1">
                        {tmap.get(u.id)!.map((t) => (
                          <Badge key={t.id} variant="outline" className="font-mono">
                            {t.name}
                          </Badge>
                        ))}
                      </div>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="text-muted-foreground">{ago(u.last_seen_at)}</TableCell>
                  <TableCell>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" aria-label={`Actions for ${u.email}`}>
                          <MoreHorizontal />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="min-w-52">
                        <DropdownMenuItem onSelect={() => setEditing(u)}>
                          <UserCog /> Edit user
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onSelect={() => navigator.clipboard.writeText(u.email).then(() => toast.success('E-mail copied'))}
                        >
                          <Copy /> Copy e-mail
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => reset.mutate(u)}>
                          <KeyRound /> Send password reset
                        </DropdownMenuItem>
                        {!self && (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem onSelect={() => patch.mutate({ u, disabled: !disabled })}>
                              {disabled ? <CircleCheck /> : <Ban />} {disabled ? 'Enable user' : 'Disable user'}
                            </DropdownMenuItem>
                            <DropdownMenuItem variant="destructive" onSelect={() => setRemoving(u)}>
                              <Trash2 /> Remove user
                            </DropdownMenuItem>
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
        </div>
      )}

      {editing && (
        <EditDialog key={editing.id} user={editing} self={editing.id === me.data?.id} onClose={() => setEditing(null)} onRemove={() => setRemoving(editing)} />
      )}

      <Dialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove user</DialogTitle>
            <DialogDescription>
              Remove {removing?.email}? They will no longer be able to sign in. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRemoving(null)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={remove.isPending} onClick={() => removing && remove.mutate(removing)}>
              Remove user
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!resetUrl} onOpenChange={(o) => !o && setResetUrl(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Password reset link</DialogTitle>
            <DialogDescription>Share this link with the user. It lets them set a new password.</DialogDescription>
          </DialogHeader>
          <div className="flex gap-2">
            <Input readOnly value={resetUrl ?? ''} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
            <Button
              variant="outline"
              onClick={() => navigator.clipboard.writeText(resetUrl ?? '').then(() => toast.success('Link copied'))}
            >
              <Copy /> Copy
            </Button>
          </div>
          {resetExp && <p className="text-muted-foreground text-xs">Expires {fmtTime(resetExp)}.</p>}
        </DialogContent>
      </Dialog>
    </>
  )
}

function EditDialog({ user, self, onClose, onRemove }: { user: UserRow; self: boolean; onClose: () => void; onRemove: () => void }) {
  const [name, setName] = useState(user.name ?? '')
  const [role, setRole] = useState<Role>(user.role)
  const [active, setActive] = useState(user.status !== 'disabled')
  const [picked, setPicked] = useState<Set<number> | null>(null)

  const current = useQuery({ queryKey: ['users', user.id, 'targets'], queryFn: () => api.get<UserTarget[]>(`/users/${user.id}/targets`) })
  const projects = useQuery({ queryKey: ['projects'], queryFn: () => api.get<Project[]>('/projects') })
  const targetQs = useQueries({
    queries: (projects.data ?? []).map((p) => ({
      queryKey: ['targets', String(p.id)],
      queryFn: () => api.get<Target[]>(`/projects/${p.id}/targets`),
    })),
  })
  const sel = picked ?? new Set((current.data ?? []).map((t) => t.id))
  const toggle = (id: number, on: boolean) => {
    const next = new Set(sel)
    on ? next.add(id) : next.delete(id)
    setPicked(next)
  }

  const save = useMutation({
    mutationFn: async () => {
      const body: Record<string, unknown> = { name }
      if (!self) {
        body.role = role
        body.disabled = !active
      }
      await api.patch(`/users/${user.id}`, body)
      if (picked) await api.put(`/users/${user.id}/targets`, { target_ids: [...picked] })
    },
    onSuccess: () => {
      toast.success('Saved')
      refresh()
      queryClient.invalidateQueries({ queryKey: ['users', user.id, 'targets'] })
      onClose()
    },
    onError: (e) => toast.error(errorMessage(e)),
  })

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[96vh] gap-3 overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit user</DialogTitle>
          <DialogDescription>Role and applier changes are written to the audit log.</DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-3">
          <Avatar className="size-10">
            <AvatarFallback className="bg-brand-muted text-brand text-sm font-medium">
              {(user.name ? user.name.split(/\s+/).slice(0, 2).map((s) => s[0]).join('') : user.email.slice(0, 2)).toUpperCase()}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <Label htmlFor="eu-name" className="sr-only">
              Name
            </Label>
            <Input id="eu-name" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
            <p className="text-muted-foreground mt-1 truncate text-xs">{user.email}</p>
          </div>
          <Badge variant="outline" className={active ? 'bg-success-muted text-success' : 'text-muted-foreground'}>
            {active ? 'active' : 'disabled'}
          </Badge>
        </div>
        <div className="space-y-2">
          <Label>Role</Label>
          <RadioGroup value={role} onValueChange={(v) => setRole(v as Role)} disabled={self}>
            {(['viewer', 'operator', 'admin'] as Role[]).map((r) => (
              <Label key={r} htmlFor={`eu-role-${r}`} className="has-data-[state=checked]:bg-muted has-data-[state=checked]:border-foreground flex items-start gap-3 rounded-lg border p-3">
                <RadioGroupItem id={`eu-role-${r}`} value={r} className="mt-0.5" />
                <span>
                  <span className="block capitalize">{r}</span>
                  <span className="text-muted-foreground block text-xs font-normal">{roleInfo[r]}</span>
                </span>
              </Label>
            ))}
          </RadioGroup>
        </div>
        <div className="space-y-2">
          <Label>Applier on</Label>
          <div className="max-h-24 space-y-1 overflow-y-auto rounded-lg border p-2">
            {targetQs.map((q, i) =>
              (q.data ?? []).map((t) => (
                <Label key={t.id} className="flex items-center gap-2 font-normal">
                  <Checkbox checked={sel.has(t.id)} onCheckedChange={(c) => toggle(t.id, c === true)} />
                  <span className="text-muted-foreground text-xs">{projects.data?.[i]?.name}</span>
                  <span className="font-mono text-xs">{t.name}</span>
                </Label>
              )),
            )}
            {(projects.isPending || current.isPending) && <Skeleton className="h-6 w-full" />}
          </div>
          <p className="text-muted-foreground text-xs">Targets this user may apply to. Ignored for viewers.</p>
        </div>
        <Label className="flex items-center justify-between gap-4 rounded-lg border p-3">
          <span>
            <span className="block">Account active</span>
            <span className="text-muted-foreground block text-xs font-normal">Disabled users can't sign in; their history stays.</span>
          </span>
          <Switch checked={active} onCheckedChange={setActive} disabled={self} />
        </Label>
        <DialogFooter className="sm:justify-between">
          {self ? (
            <span />
          ) : (
            <Button variant="ghost" className="text-destructive" onClick={onRemove}>
              <Trash2 /> Remove user
            </Button>
          )}
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button disabled={save.isPending} onClick={() => save.mutate()}>
              Save changes
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function InviteDialog() {
  const [open, setOpen] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState<Role>('viewer')

  const create = useMutation({
    mutationFn: () => api.post<User>('/users', { email, password, role }),
    onSuccess: (u) => {
      refresh()
      toast.success(`Invited ${u.email}`)
      setOpen(false)
      setEmail('')
      setPassword('')
      setRole('viewer')
    },
    onError: (e) => toast.error(errorMessage(e)),
  })

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">
          <UserPlus /> Invite user
        </Button>
      </DialogTrigger>
      <DialogContent>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            create.mutate()
          }}
        >
          <DialogHeader>
            <DialogTitle>Invite user</DialogTitle>
            <DialogDescription>Create an account and share the password with them.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="inv-email">Email</Label>
            <Input id="inv-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="inv-pw">Password</Label>
            <Input id="inv-pw" type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} />
            <p className="text-muted-foreground text-xs">At least 8 characters.</p>
          </div>
          <div className="space-y-2">
            <Label>Role</Label>
            <RadioGroup value={role} onValueChange={(v) => setRole(v as Role)}>
              {(['viewer', 'operator', 'admin'] as Role[]).map((r) => (
                <Label key={r} htmlFor={`inv-role-${r}`} className="has-data-[state=checked]:bg-muted has-data-[state=checked]:border-foreground flex items-start gap-3 rounded-lg border p-3">
                  <RadioGroupItem id={`inv-role-${r}`} value={r} className="mt-0.5" />
                  <span>
                    <span className="block capitalize">{r}</span>
                    <span className="text-muted-foreground block text-xs font-normal">{roleInfo[r]}</span>
                  </span>
                </Label>
              ))}
            </RadioGroup>
          </div>
          <DialogFooter>
            <Button type="submit" disabled={create.isPending || password.length < 8}>
              {create.isPending ? 'Inviting…' : 'Invite'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
