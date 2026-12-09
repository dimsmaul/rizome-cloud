import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Navigate, useNavigate } from 'react-router-dom'
import { AlertCircle, Eye, EyeOff, Waypoints } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { api, errorMessage, queryClient } from '@/lib/api'
import { useMe } from '@/lib/auth'
import type { Me } from '@/lib/types'

export default function LoginPage() {
  const { data: me } = useMe()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const login = useMutation({
    mutationFn: () => api.post<Me>('/auth/login', { email, password }),
    onSuccess: (user) => {
      queryClient.setQueryData(['me'], user)
      navigate('/projects')
    },
  })

  if (me) return <Navigate to="/projects" replace />

  const bad = login.isError

  return (
    <div className="bg-canvas flex min-h-svh flex-col items-center justify-center p-6">
      <div className="bg-card w-full max-w-100 rounded-xl border p-8 shadow-xs">
        <div className="bg-brand text-brand-foreground mb-6 flex size-9 items-center justify-center rounded-lg">
          <Waypoints className="size-5" />
        </div>
        <h1 className="text-xl font-semibold tracking-tight">Sign in to rizome cloud</h1>
        <p className="text-muted-foreground mt-1 mb-5 text-sm">Schema migrations for every repo, in one place.</p>
        <form
          className="space-y-4 [&_input]:!bg-background [&_label]:text-[13px] [&_label]:font-normal"
          onSubmit={(e) => {
            e.preventDefault()
            login.mutate()
          }}
        >
          {bad && (
            <Alert variant="destructive">
              <AlertCircle />
              <AlertTitle>Login failed</AlertTitle>
              <AlertDescription>{errorMessage(login.error)}</AlertDescription>
            </Alert>
          )}
          <div className="space-y-2">
            <Label htmlFor="email">E-mail</Label>
            <Input id="email" type="email" autoComplete="username" required aria-invalid={bad} value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="password">Password</Label>
            <div className="relative">
              <Input
                id="password"
                type={show ? 'text' : 'password'}
                autoComplete="current-password"
                required
                aria-invalid={bad}
                className="pr-9"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <button
                type="button"
                aria-label={show ? 'Hide password' : 'Show password'}
                className="text-muted-foreground hover:text-foreground absolute inset-y-0 right-0 flex w-9 items-center justify-center"
                onClick={() => setShow(!show)}
              >
                {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>
          </div>
          <Button type="submit" className="h-9 w-full" disabled={login.isPending}>
            {login.isPending ? 'Signing in…' : 'Sign in'}
          </Button>
        </form>
        <p className="text-muted-foreground mt-5 text-center text-xs">Ask an admin for an invite if you don't have an account.</p>
      </div>
      <div className="text-muted-foreground absolute bottom-6 font-mono text-xs">rizome cloud</div>
    </div>
  )
}
