// Response shapes of `/v1` routes the API has not built yet (M1 brand and prompts, M2 analytics
// and answers). They follow the source contract and this file is deleted when those slices put
// their schemas in crates/api/contract/openapi.yaml and `bun run gen:types` covers them.
// shortcut: local copy of unbuilt contract shapes, drop it when M1 and M2 land.

export type MetricValue = { value: number | null; delta: number | null; deltaAvailable: boolean }

export type AnalyticsBrand = { key: string; name: string; domain: string; isOwned: boolean }

export type TrendSeries = {
  brands: AnalyticsBrand[]
  points: Array<{ date: string; scores: Record<string, number | null> }>
  unit: string
}

export type LeaderboardEntry = {
  rank: number | null
  brand: AnalyticsBrand
  visibilityScore: number | null
  delta: number | null
  shareOfVoice: number | null
  citationShare: number | null
  averagePosition: number | null
  mentions: number
}

export type PlatformRow = {
  providerId: string
  visibilityScore: MetricValue
  citationShare: MetricValue
  averagePosition: MetricValue
  answerCount: number
  status: 'active' | 'off' | 'degraded'
}

export type TopicRanking = {
  topic: string
  promptCount: number
  answerCount: number
  visibilityScore: MetricValue
}

export type AnalyticsOverview = {
  project: { id: string; brandName: string; siteDomain: string; status: string }
  window: {
    label: string
    comparisonLabel: string
    startDate: string
    endDate: string
    answerCount: number
    providerCount: number
  }
  promptsTracked: number
  promptsMeasured: number
  providers: Array<{ id: string; displayName: string; status: string }>
  overview: {
    visibilityScore: MetricValue
    citationShare: MetricValue
    averagePosition: MetricValue
    trend: TrendSeries
    leaderboard: LeaderboardEntry[]
    providerBreakdown: PlatformRow[]
    changeFeed: Array<{ kind: string; providerId: string; value: number; delta: number }>
    topicRankings: TopicRanking[]
  }
  lastScanAt?: string | null
  sectionNotices?: Record<string, string>
  metricNotes?: Record<string, string>
}

export type Prompt = {
  id: string
  text: string
  topic: string | null
  persona: string
  intent: string | null
  list: 'tracked' | 'archived'
  status: string
  branded: boolean
  scored: boolean
  updatedAt?: string
}

export type Prompts = { prompts: Prompt[]; counts?: Record<string, number> }

export type AddPromptResult = {
  promptId: string
  existing: boolean
  activeCount: number
  cap: number
}

export type PromptMetrics = {
  visibilityRank: number | null
  visibilityScore: MetricValue
  shareOfVoice: MetricValue
  averagePosition: MetricValue
  citationShare: MetricValue
  citationRank: number | null
  executions: number
}

export type PromptRow = {
  id: string
  text: string
  topic: string | null
  intent: string | null
  metrics: PromptMetrics
}

export type PromptAnalytics = {
  window: { label: string; comparisonLabel?: string; answerCount: number }
  prompts: PromptRow[]
  pageInfo: { hasNextPage: boolean; nextCursor?: string | null; totalCount?: number }
}

export type Answer = {
  id: string
  promptId: string
  promptText: string | null
  platform: string
  observedAt: string
  answer: { text: string | null; source: string | null; truncated: boolean; length: number | null }
  brandMentioned: boolean | null
  brandRecommended: boolean | null
  ownDomainCited: boolean | null
  position: number | null
  sentiment: string | null
  brandsMentioned: Array<{
    name: string
    owned: boolean
    recommended: boolean | null
    listRank: number | null
    sentiment: string | null
  }>
  citedUrls?: Array<string | { url: string; title?: string | null }>
  citedUrlCount?: number
}

export type AnswerPage = {
  answers: Answer[]
  pageInfo: { limit: number; hasNextPage: boolean; nextCursor?: string; totalCount?: number }
  nextCursor: string | null
}

export type BrandProfile = {
  version: number
  positioning: string | null
  audience: string | null
  productDescription: string | null
  competitors: string[]
  competitorRoster?: Array<{ name: string; domain: string | null; aliases: string[] }>
}

export type VisibilityRun = {
  runId: string
  projectId: string
  promptCount: number
  platformCount: number
  expectedMinutes: number
}

const PLATFORM_NAMES: Record<string, string> = {
  openai: 'ChatGPT',
  claude: 'Claude',
  perplexity: 'Perplexity',
  gemini: 'Gemini',
}

export function platformName(id: string): string {
  return PLATFORM_NAMES[id.toLowerCase()] ?? id
}

// Content plan action statuses: the label and the pill tone (`good` when absent).
export const STATUS_LABELS: Record<string, string> = {
  suggested: 'To do',
  in_progress: 'Started',
  sent: 'Sent',
  done: 'Done',
  verified: 'Verified',
  unverified: 'Not verified',
  dismissed: 'Dismissed',
  superseded: 'Replaced',
}
export const STATUS_TONES: Record<string, 'neutral' | 'warn'> = {
  suggested: 'neutral',
  dismissed: 'neutral',
  superseded: 'neutral',
  unverified: 'warn',
}
export const DELIVERY_LABELS: Record<string, string> = {
  scheduled: 'Scheduled',
  in_review: 'PR open',
  live: 'Live',
  failed: 'Failed',
  cancelled: 'Cancelled',
}
export const DELIVERY_TONES: Record<string, 'neutral' | 'good' | 'warn' | 'bad'> = {
  scheduled: 'neutral',
  in_review: 'warn',
  live: 'good',
  failed: 'bad',
  cancelled: 'neutral',
}

export function ago(when: Date | string | number): string {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(when).getTime()) / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  if (minutes < 1440) return `${Math.round(minutes / 60)}h ago`
  return `${Math.round(minutes / 1440)}d ago`
}
