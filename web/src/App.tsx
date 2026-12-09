import { Suspense, lazy, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Link, NavLink, Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { FolderGit2, MoreVertical, PanelLeft, Rocket, ScrollText, Settings, Users, Waypoints } from 'lucide-react'
import { NotificationsBell } from '@/components/Notifications'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { QueryError } from '@/components/shared'
import { api, queryClient } from '@/lib/api'
import { useMe } from '@/lib/auth'
import { cn } from '@/lib/utils'
import LoginPage from '@/pages/Login'
import ProjectsPage from '@/pages/Projects'
import ProjectPage from '@/pages/Project'
import TargetPage from '@/pages/Target'
import PlanPage from '@/pages/Plan'
import UsersPage from '@/pages/Users'
import AuditPage from '@/pages/Audit'
import DeploymentsPage from '@/pages/Deployments'
import NodePage from '@/pages/Node'
import SettingsPage from '@/pages/Settings'

const Reset = lazy(() => import('@/pages/Reset'))

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/reset" element={<Suspense fallback={null}><Reset /></Suspense>} />
      <Route element={<Shell />}>
        <Route index element={<Navigate to="/projects" replace />} />
        <Route path="projects" element={<ProjectsPage />} />
        <Route path="projects/:id" element={<ProjectPage />} />
        <Route path="projects/:id/nodes/:node" element={<NodePage />} />
        <Route path="deployments" element={<DeploymentsPage />} />
        <Route path="targets/:id" element={<TargetPage />} />
        <Route path="plans/:id" element={<PlanPage />} />
        <Route path="users" element={<UsersPage />} />
        <Route path="audit" element={<AuditPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/projects" replace />} />
      </Route>
    </Routes>
  )
}

/** Logged-in layout: top bar + page. Redirects to /login when not logged in. */
function Shell() {
  const { data: me, isPending, error } = useMe()
  const navigate = useNavigate()
  const logout = useMutation({
    mutationFn: () => api.post('/auth/logout'),
    onSettled: () => {
      queryClient.clear()
      navigate('/login')
    },
  })

  const [collapsed, setCollapsed] = useState(false)
  const { pathname, search } = useLocation()
  const planId = pathname.match(/^\/plans\/(\d+)/)?.[1]
  const plan = useQuery({
    queryKey: ['crumb-plan', planId],
    queryFn: () => api.get<{ target_id: number; target_name: string }>(`/plans/${planId}`),
    enabled: !!planId,
  })
  const targetId = pathname.match(/^\/targets\/(\d+)/)?.[1] ?? (plan.data ? String(plan.data.target_id) : undefined)
  const target = useQuery({
    queryKey: ['crumb-target', targetId],
    queryFn: () => api.get<{ project_id: number; name: string }>(`/targets/${targetId}`),
    enabled: !!targetId,
  })
  const projectId = pathname.match(/^\/projects\/(\d+)/)?.[1] ?? (target.data ? String(target.data.project_id) : undefined)
  const projectName = useQuery({
    queryKey: ['project-name', projectId],
    queryFn: () => api.get<{ name: string }>(`/projects/${projectId}`),
    enabled: !!projectId,
  })

  if (isPending) return <Skeleton className="m-8 h-32" />
  if (error) return <div className="p-8"><QueryError error={error} /></div>
  if (!me) return <Navigate to="/login" replace />

  const link = ({ isActive }: { isActive: boolean }) =>
    cn(
      'flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[13px] transition-colors [&>svg]:shrink-0',
      isActive ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground' : 'text-muted-foreground hover:bg-sidebar-accent/60 hover:text-foreground',
    )

  const seg = pathname.split('/')[1]
  // targets and plans live under a project, so Projects stays the active section there
  const inProjects = seg === 'projects' || seg === 'targets' || seg === 'plans'
  const section = { deployments: 'Deployments', audit: 'Audit log', users: 'Users', settings: 'Settings' }[seg]
  const crumbs: { label: string; to?: string }[] = []
  if (section) crumbs.push({ label: section })
  if (inProjects) crumbs.push({ label: 'Projects', to: '/projects' })
  if (projectId) crumbs.push({ label: projectName.data?.name ?? '…', to: `/projects/${projectId}` })
  const tab = new URLSearchParams(search).get('tab')
  const tabLabel = { registry: 'Registry', lineage: 'Lineage', erd: 'ERD', commits: 'Commits', nodes: 'Nodes' }[tab ?? '']
  if (seg === 'projects' && tabLabel && !pathname.includes('/nodes/')) crumbs.push({ label: tabLabel })
  const nm = pathname.match(/^\/projects\/\d+\/nodes\/([^/]+)/)
  if (nm) {
    crumbs.push({ label: 'Nodes', to: `/projects/${projectId}?tab=nodes` })
    crumbs.push({ label: decodeURIComponent(nm[1]) })
  }
  if (targetId) crumbs.push({ label: target.data?.name ?? plan.data?.target_name ?? '…', to: planId ? `/targets/${targetId}` : undefined })
  if (planId) crumbs.push({ label: `Plan #${planId}` })
  if (crumbs.length > 0) delete crumbs[crumbs.length - 1].to
  const initials = me.email.slice(0, 2).toUpperCase()
  const avatar = (
    <Avatar size="sm">
      <AvatarFallback className="bg-brand-muted text-[10px] font-medium text-brand">{initials}</AvatarFallback>
    </Avatar>
  )

  return (
    <div className="flex min-h-svh bg-background">
      {!collapsed && (
        <aside className="sticky top-0 flex h-svh w-60 shrink-0 flex-col border-r bg-sidebar text-sidebar-foreground">
          <div className="flex items-center gap-2 px-4 pb-3 pt-4">
            <span className="flex size-6 items-center justify-center rounded-md bg-brand text-brand-foreground">
              <Waypoints className="size-3.5" />
            </span>
            <span className="text-[15px] font-semibold tracking-tight">
              rizome <span className="font-normal text-muted-foreground">cloud</span>
            </span>
          </div>
          <div className="px-2.5 pt-3">
            <div className="px-2.5 pb-1.5 text-xs text-muted-foreground">Platform</div>
            <nav className="flex flex-col gap-0.5">
              <NavLink to="/projects" className={({ isActive }) => link({ isActive: isActive || inProjects })}><FolderGit2 className="size-4" />Projects</NavLink>
              <NavLink to="/deployments" className={link}><Rocket className="size-4" />Deployments</NavLink>
              <NavLink to="/audit" className={link}><ScrollText className="size-4" />Audit log</NavLink>
              {me.role === 'admin' && <NavLink to="/users" className={link}><Users className="size-4" />Users</NavLink>}
              {me.role === 'admin' && <NavLink to="/settings" className={link}><Settings className="size-4" />Settings</NavLink>}
            </nav>
          </div>
          <div className="mt-auto">
            <div className="px-5 pb-2 font-mono text-xs text-muted-foreground">rizome · cloud</div>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" className="flex w-full items-center gap-2 border-t px-4 py-3 text-left text-sm hover:bg-sidebar-accent">
                  {avatar}
                  <span className="min-w-0 flex-1 truncate text-[13px]">{me.email}</span>
                  <MoreVertical className="size-4 text-muted-foreground" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" side="top">
                <DropdownMenuItem onSelect={() => logout.mutate()}>Log out</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </aside>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-13 items-center gap-3 border-b bg-background px-4">
          <Button variant="ghost" size="icon" aria-label="Toggle sidebar" onClick={() => setCollapsed((c) => !c)}>
            <PanelLeft className="size-4" />
          </Button>
          <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-[13px] text-muted-foreground">
            {crumbs.map((c, i) => (
              <span key={i} className="flex items-center gap-2">
                {i > 0 && <span>/</span>}
                {c.to ? (
                  <Link to={c.to} className="hover:text-foreground">{c.label}</Link>
                ) : (
                  <span className={i === crumbs.length - 1 ? 'text-foreground' : ''}>{c.label}</span>
                )}
              </span>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2 text-sm">
            <NotificationsBell />
            {avatar}
            <span className="text-[13px]">{me.email}</span>
          </div>
        </header>
        <main className="w-full px-6 py-6">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
