import { QueryClientProvider } from '@tanstack/react-query'
import { createRootRoute, createRouter, Outlet } from '@tanstack/react-router'
import { queryClient } from '@/lib/api'
import { actionRoute } from '@/routes/action'
import { analyticsRoute } from '@/routes/analytics/index'
import { chatRoute, pulseRoute } from '@/routes/chat'
import { contentRoute, deliveryRoute } from '@/routes/content'
import { loginRoute } from '@/routes/login'
import { planRoute } from '@/routes/plan'
import { promptRoute } from '@/routes/prompt'
import { setupRoute } from '@/routes/setup'
import { indexRoute, shellRoute } from '@/routes/shell'

export const rootRoute = createRootRoute({
  component: () => (
    <QueryClientProvider client={queryClient}>
      <Outlet />
    </QueryClientProvider>
  ),
})

const routeTree = rootRoute.addChildren([
  indexRoute,
  loginRoute,
  shellRoute.addChildren([
    pulseRoute,
    chatRoute,
    analyticsRoute,
    planRoute,
    actionRoute,
    contentRoute,
    deliveryRoute,
    promptRoute,
    setupRoute,
  ]),
])

export const router = createRouter({ routeTree })

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
