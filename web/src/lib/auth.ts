import { useQuery } from '@tanstack/react-query'
import { api, ApiError } from '@/lib/api'
import type { Me, Role } from '@/lib/types'

/** The logged-in user; data is null when not logged in (401). */
export function useMe() {
  return useQuery({
    queryKey: ['me'],
    queryFn: async () => {
      try {
        return await api.get<Me>('/me')
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null
        throw e
      }
    },
  })
}

/** True when the user's role is one of roles. Viewers are read-only. */
export function useCan(...roles: Role[]): boolean {
  const { data } = useMe()
  return !!data && roles.includes(data.role)
}
