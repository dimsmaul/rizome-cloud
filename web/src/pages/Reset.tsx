import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { Waypoints } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { QueryError } from '@/components/shared'
import { api } from '@/lib/api'

export default function ResetPage() {
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''
  const navigate = useNavigate()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const mismatch = confirm !== '' && confirm !== password
  const reset = useMutation({
    mutationFn: () => api.post('/auth/reset', { token, password }),
    onSuccess: () => {
      toast.success('Password updated. Sign in with your new password.')
      navigate('/login')
    },
  })

  return (
    <div className="bg-canvas flex min-h-svh flex-col items-center justify-center p-6">
      <div className="bg-card w-full max-w-100 rounded-xl border p-8 shadow-xs">
        <div className="bg-brand text-brand-foreground mb-6 flex size-9 items-center justify-center rounded-lg">
          <Waypoints className="size-5" />
        </div>
        <h1 className="text-xl font-semibold tracking-tight">Set a new password</h1>
        <p className="text-muted-foreground mt-1 mb-5 text-sm">Choose a password for your rizome cloud account.</p>
        <form
          className="space-y-4 [&_input]:!bg-background [&_label]:text-[13px] [&_label]:font-normal"
          onSubmit={(e) => {
            e.preventDefault()
            if (!mismatch) reset.mutate()
          }}
        >
          <QueryError error={reset.error} />
          <div className="space-y-2">
            <Label htmlFor="new-password">New password</Label>
            <Input id="new-password" type="password" autoComplete="new-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="confirm-password">Confirm password</Label>
            <Input
              id="confirm-password"
              type="password"
              autoComplete="new-password"
              required
              aria-invalid={mismatch}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
            {mismatch && <p className="text-destructive text-xs">Passwords do not match.</p>}
          </div>
          <Button type="submit" className="h-9 w-full" disabled={reset.isPending || mismatch || !token}>
            {reset.isPending ? 'Saving…' : 'Set password'}
          </Button>
          {!token && <p className="text-destructive text-center text-xs">Reset link is missing its token.</p>}
        </form>
      </div>
    </div>
  )
}
