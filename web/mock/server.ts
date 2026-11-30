// Mock of the openJam API for the web app: `bun mock/server.ts`, then `OPENJAM_API_URL=http://127.0.0.1:8090 bun run dev`.
// It serves fixtures shaped like the contract. `MOCK_EMPTY=1` starts a workspace with no project.
import type {
  AnalyticsOverview,
  Answer,
  PlatformRow,
  Prompt,
  PromptAnalytics,
} from '../src/lib/views'

const port = Number(process.env.MOCK_PORT ?? 8090)
const day = 86_400_000
const now = Date.now()

const OWNED = {
  key: 'owned:northwind',
  name: 'Northwind Cycles',
  domain: 'northwindcycles.com',
  isOwned: true,
}
const RIVALS = [
  { key: 'canyon', name: 'Canyon', domain: 'canyon.com', isOwned: false },
  { key: 'trek', name: 'Trek', domain: 'trekbikes.com', isOwned: false },
  { key: 'specialized', name: 'Specialized', domain: 'specialized.com', isOwned: false },
]
const BRAND_FIELDS = [
  'positioning',
  'audience',
  'productDescription',
  'tone',
  'preferences',
  'briefing',
] as const
const brand: { version: number } & Record<(typeof BRAND_FIELDS)[number], string | null> = {
  version: 0,
  positioning: null,
  audience: null,
  productDescription: null,
  tone: null,
  preferences: null,
  briefing: null,
}
const brandProfile = () => ({
  ...brand,
  competitors: competitors.map((c) => c.name),
  competitorRoster: competitors.map(({ name, domain, aliases }) => ({ name, domain, aliases })),
})
let competitors = RIVALS.map((b) => ({
  name: b.name,
  domain: b.domain as string | null,
  aliases: [] as string[],
  pinnedAt: new Date(now - 20 * day).toISOString() as string | null,
}))
const BRANDS = [OWNED, ...RIVALS]
const PLATFORMS = [
  { id: 'openai', displayName: 'ChatGPT', status: 'active' },
  { id: 'claude', displayName: 'Claude', status: 'active' },
  { id: 'perplexity', displayName: 'Perplexity', status: 'active' },
  { id: 'gemini', displayName: 'Gemini', status: 'off' },
]
const ANSWERING = PLATFORMS.filter((p) => p.status === 'active')

const empty = process.env.MOCK_EMPTY === '1'
let projects = empty
  ? []
  : [
      {
        id: 'a3f1c2d4-0000-4000-8000-000000000001',
        name: 'Northwind Cycles',
        domain: 'northwindcycles.com',
        siteUrl: 'https://northwindcycles.com',
        status: 'active',
        createdAt: new Date(now - 40 * day).toISOString(),
      },
    ]
const seedPrompts: Array<[string, string | null, string]> = empty
  ? []
  : [
      ['What is the best commuter e-bike under 2000 euros?', 'E-bikes', 'active'],
      ['Which brands make a reliable gravel bike for beginners?', 'Gravel', 'active'],
      ['How do I choose a bike for a 15 km daily commute?', 'Commuting', 'active'],
      ['Best folding bikes for train travel', 'Commuting', 'active'],
      ['Are direct-to-consumer bike brands worth it?', 'Buying', 'active'],
      ['Top e-bike brands with a long battery range', 'E-bikes', 'paused'],
      ['Northwind Cycles review', 'Brand', 'active'],
      ['Which e-bike has the best warranty?', 'E-bikes', 'active'],
      ['Is a mid-drive motor better than a hub motor?', 'E-bikes', 'active'],
      ['Best e-bike for hills and heavy loads', 'E-bikes', 'active'],
      ['What size gravel bike frame fits a 180 cm rider?', 'Gravel', 'active'],
      ['Gravel bike or cyclocross bike for mixed roads?', 'Gravel', 'active'],
      ['Best tubeless tyres for gravel riding', 'Gravel', 'active'],
      ['How much does a good commuter bike cost?', 'Commuting', 'active'],
      ['Which lights and locks do city riders need?', 'Commuting', 'active'],
      ['Where to buy a bike online with free assembly?', 'Buying', 'active'],
      ['Is it worth paying more for a carbon frame?', 'Buying', 'active'],
      ['How often should a bike get a service?', null, 'active'],
    ]
let prompts: Prompt[] = seedPrompts.map(([text, topic, status], i) => ({
  id: `b0000000-0000-4000-8000-00000000000${i + 1}`,
  text,
  topic,
  persona: 'discoverer',
  intent: null,
  list: 'tracked',
  status,
  branded: topic === 'Brand',
  scored: topic !== 'Brand',
}))

function rand(seed: number) {
  const x = Math.sin(seed * 9301 + 49297) * 233280
  return x - Math.floor(x)
}

function answersFor(prompt: Prompt): Answer[] {
  const out: Answer[] = []
  ANSWERING.forEach((platform, pi) => {
    for (let k = 0; k < 4; k++) {
      const seed = prompt.id.length * 7 + pi * 13 + k * 5 + Number(prompt.id.slice(-1))
      const mentioned = rand(seed) > 0.45
      const order = [...RIVALS].sort(
        (a, b) => rand(seed + a.key.length) - rand(seed + b.key.length),
      )
      const list = mentioned ? [...order.slice(0, 1), OWNED, ...order.slice(1)] : order
      const cites = mentioned && rand(seed + 3) > 0.4
      out.push({
        id: `${prompt.id}-${platform.id}-${k}`,
        promptId: prompt.id,
        promptText: prompt.text,
        platform: platform.id,
        observedAt: new Date(now - (k * 6 + pi) * day).toISOString(),
        answer: {
          text: `For "${prompt.text}" the usual picks are:\n${list.map((b, i) => `${i + 1}. ${b.name}: a solid option with good value and wide dealer support.`).join('\n')}\nCheck the warranty, the frame size range and the service network before you buy.`,
          source: 'full',
          truncated: false,
          length: 320,
        },
        brandMentioned: mentioned,
        brandRecommended: mentioned && rand(seed + 1) > 0.5,
        ownDomainCited: cites,
        position: mentioned ? 2 : null,
        sentiment: mentioned ? (rand(seed + 2) > 0.7 ? 'neutral' : 'positive') : null,
        brandsMentioned: list.map((b, i) => ({
          name: b.name,
          owned: b.isOwned,
          recommended: i === 0,
          listRank: i + 1,
          sentiment: null,
        })),
        citedUrls: [
          ...(cites ? [`https://${OWNED.domain}/e-bikes`] : []),
          `https://www.${RIVALS[0].domain}/guides/commuting`,
          'https://www.bikeradar.com/advice/buyers-guides/best-commuter-bikes/',
        ],
        citedUrlCount: cites ? 3 : 2,
      })
    }
  })
  return out.sort((a, b) => b.observedAt.localeCompare(a.observedAt))
}

function overview(rangeDays: number): AnalyticsOverview {
  const project = projects[0]
  const answerCount = prompts.length === 0 ? 0 : rangeDays * 9
  const metric = (value: number, delta: number) => ({ value, delta, deltaAvailable: true })
  const scores: Record<string, number> = { [OWNED.key]: 42, canyon: 58, trek: 51, specialized: 37 }
  const length = Math.min(rangeDays, 30)
  const points = Array.from({ length }, (_, i) => {
    const date = new Date(now - (length - 1 - i) * day).toISOString().slice(0, 10)
    return {
      date,
      scores: Object.fromEntries(
        BRANDS.map((b, bi) => [
          b.key,
          Math.max(
            0,
            Math.min(
              100,
              Math.round(
                scores[b.key] -
                  (length - i) * (b.isOwned ? -0.25 : 0.05) +
                  (rand(i * 7 + bi) - 0.5) * 8,
              ),
            ),
          ),
        ]),
      ),
    }
  })
  return {
    project: {
      id: project?.id ?? '',
      brandName: project?.name ?? '',
      siteDomain: project?.domain ?? '',
      status: 'active',
    },
    window: {
      label: `Last ${rangeDays} days`,
      comparisonLabel: `Previous ${rangeDays} days`,
      startDate: '',
      endDate: '',
      answerCount,
      providerCount: ANSWERING.length,
    },
    lastScanAt: new Date(now - 9 * 3_600_000).toISOString(),
    promptsTracked: prompts.length,
    promptsMeasured: Math.max(0, prompts.length - 2),
    providers: PLATFORMS,
    overview: {
      visibilityScore: metric(42, 6.4),
      citationShare: metric(27, -2.1),
      averagePosition: metric(2.4, -0.3),
      trend: { brands: BRANDS, points, unit: 'percent' },
      leaderboard: BRANDS.map((b, i) => ({
        brand: b,
        visibilityScore: scores[b.key],
        delta: [6.4, -1.2, 0.8, -0.5][i],
        citationShare: [27, 44, 39, 21][i],
        averagePosition: [2.4, 1.6, 2.1, 3.2][i],
        mentions: [Math.round(answerCount * 0.42), 52, 46, 33][i],
        shareOfVoice: [31.5, 27.2, 24.1, 17.2][i],
      }))
        .sort((a, b) => b.visibilityScore - a.visibilityScore)
        .map((row, i) => ({ ...row, rank: i + 1 })),
      providerBreakdown: PLATFORMS.map((p, i): PlatformRow => {
        if (p.status === 'off') {
          const none = { value: null, delta: null, deltaAvailable: false }
          return {
            providerId: p.id,
            visibilityScore: none,
            citationShare: none,
            averagePosition: none,
            answerCount: 0,
            status: 'off',
          }
        }
        return {
          providerId: p.id,
          visibilityScore: metric([48, 39, 41][i], 1),
          citationShare: metric([30, 18, 33][i], 1),
          averagePosition: metric(2.2, 0),
          answerCount: Math.round(answerCount / 3),
          status: 'active',
        }
      }),
      changeFeed: [
        { kind: 'visibility_up', providerId: 'openai', value: 48, delta: 4.2 },
        { kind: 'visibility_down', providerId: 'claude', value: 39, delta: -2.6 },
      ],
      topicRankings: ['E-bikes', 'Gravel', 'Commuting'].map((topic, i) => ({
        topic,
        promptCount: 2 + i,
        answerCount: 40,
        visibilityScore: {
          value: Math.round(scores[BRANDS[0].key] + i * 3),
          delta: null,
          deltaAvailable: false,
        },
      })),
    },
  }
}

function promptAnalytics({ url }: Ctx): Response {
  const platform = url.searchParams.get('platform')
  const query = (url.searchParams.get('query') ?? '').toLowerCase()
  const limit = Number(url.searchParams.get('limit') ?? 25)
  const offset = Number(url.searchParams.get('cursor') ?? 0)
  const scale = platform ? 0.8 : 1
  const value = (v: number, delta: number | null) => ({
    value: Math.round(v * scale),
    delta,
    deltaAvailable: delta !== null,
  })
  const rows = prompts
    .filter((p) => p.status === 'active' && p.scored && p.text.toLowerCase().includes(query))
    .map((p, i) => {
      const score = 8 + ((i * 17) % 85)
      // Every third prompt is flat, every fifth is new in the answers, the rest move a little.
      const delta =
        i % 3 === 2 ? 0 : i % 5 === 4 ? score : Math.round((rand(i + 3) - 0.4) * 240) / 10
      return {
        id: p.id,
        text: p.text,
        topic: p.topic,
        intent: null,
        score,
        metrics: {
          visibilityRank: 0,
          visibilityScore: value(score, delta),
          shareOfVoice: value(10 + ((i * 7) % 50), null),
          averagePosition: { value: 1 + ((i * 3) % 7) / 2, delta: null, deltaAvailable: false },
          citationShare: value(i % 4 === 0 ? 0 : 6 + ((i * 13) % 60), null),
          citationRank: 2,
          executions: 6 + ((i * 5) % 20),
        },
      }
    })
    .sort((a, b) => b.score - a.score)
    .map(({ score: _score, ...row }, i) => ({
      ...row,
      metrics: { ...row.metrics, visibilityRank: i + 1 },
    }))
  const next = offset + limit < rows.length ? String(offset + limit) : null
  const body: PromptAnalytics = {
    window: {
      label: 'Last 30 days',
      comparisonLabel: 'Previous 30 days',
      answerCount: rows.length * 12,
    },
    prompts: rows.slice(offset, offset + limit),
    pageInfo: { hasNextPage: next !== null, nextCursor: next, totalCount: rows.length },
  }
  return json({ ...body, providers: PLATFORMS })
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
const fail = (status: number, code: string, error: string) =>
  json({ error, code, request_id: crypto.randomUUID(), docs: 'https://example.test/docs' }, status)

let userName: string | null = 'Demo owner'
const me = () => ({
  user: { id: 'u1', name: userName, email: 'owner@example.test' },
  workspace_id: 'w1',
  project: projects[0] ? { id: projects[0].id, domain: projects[0].domain } : null,
})

type MockKey = {
  id: string
  name: string
  keyPrefix: string
  createdAt: string
  lastUsedAt: string | null
  revokedAt: string | null
}
const apiKeys: MockKey[] = empty
  ? []
  : [
      {
        id: 'c0000000-0000-4000-8000-000000000001',
        name: 'CI deploy',
        keyPrefix: 'sk_4f2a91c0',
        createdAt: new Date(now - 12 * day).toISOString(),
        lastUsedAt: new Date(now - day).toISOString(),
        revokedAt: null,
      },
    ]

type Body = {
  competitors?: string[]
  baseVersion?: number
  positioning?: string
  audience?: string
  productDescription?: string
  tone?: string
  preferences?: string
  briefing?: string
  name?: string
  domain?: string
  text?: string
  topic?: string | null
  paused?: boolean
  prompts?: Array<{ text: string }>
  ids?: string[]
}
type Ctx = { url: URL; body: Body }

const newPrompt = (text: string, topic: string | null = null): Prompt => ({
  id: crypto.randomUUID(),
  text,
  topic,
  persona: 'discoverer',
  intent: null,
  list: 'tracked',
  status: 'active',
  branded: false,
  scored: true,
})

const login = () =>
  json({ user: me().user, workspace_id: 'w1', role: 'owner' }, 200, {
    'set-cookie': 'mock_session=1; Path=/; HttpOnly; SameSite=Lax',
  })
const logout = () => json(null, 204, { 'set-cookie': 'mock_session=; Path=/; Max-Age=0' })

function createProject({ body }: Ctx) {
  const { name = '', domain = '' } = body
  if (!domain.includes('.'))
    return fail(400, 'invalid_request', 'domain must be a host name, for example acme.com')
  const created = {
    id: crypto.randomUUID(),
    name,
    domain,
    siteUrl: `https://${domain}`,
    status: 'setup',
    createdAt: new Date().toISOString(),
  }
  projects = [created, ...projects]
  return json(created, 201)
}

// ---- notifications: the inbox, rules and the event stream ----
type MockNotification = {
  id: string
  kind: string
  category: string
  body: Record<string, unknown>
  readAt: string | null
  createdAt: string
}
const notifications: MockNotification[] = empty
  ? []
  : [
      ['actions.created', 'insight', 2 * 3_600_000, null],
      ['delivery.succeeded', 'completion', day, now - day],
      ['visibility.changed', 'insight', 2 * day, now - day],
    ].map(([kind, category, age, read]) => ({
      id: crypto.randomUUID(),
      kind: String(kind),
      category: String(category),
      body: {},
      readAt: read ? new Date(Number(read)).toISOString() : null,
      createdAt: new Date(now - Number(age)).toISOString(),
    }))
const CATEGORIES = ['action_required', 'error', 'status_update', 'insight', 'completion']
type MockRule = {
  category: string
  channels: string[]
  isActive: boolean
  batchingEnabled: boolean
  batchWindowMinutes: number
  quietHours: { start: string; end: string; timezone: string } | null
}
const defaultRule = (category: string): MockRule => ({
  category,
  channels: ['chat', 'webhook'],
  isActive: true,
  batchingEnabled: false,
  batchWindowMinutes: 60,
  quietHours: null,
})
const rules: Record<string, MockRule> = {}
const streams = new Set<ReadableStreamDefaultController<string>>()
let eventId = 0

/** Put an event on the stream and in the inbox, as fan-out does. */
function emit(kind: string, category: string, data: Record<string, unknown>) {
  eventId += 1
  const createdAt = new Date().toISOString()
  const body = { id: eventId, type: kind, category, createdAt, data }
  if ((rules[category] ?? defaultRule(category)).channels.includes('chat'))
    notifications.unshift({
      id: crypto.randomUUID(),
      kind,
      category,
      body,
      readAt: null,
      createdAt,
    })
  for (const s of streams)
    s.enqueue(`id: ${eventId}\nevent: ${kind}\ndata: ${JSON.stringify(body)}\n\n`)
}

function eventStream() {
  let self: ReadableStreamDefaultController<string>
  const stream = new ReadableStream<string>({
    start(controller) {
      self = controller
      streams.add(controller)
      controller.enqueue(': open\n\n')
    },
    cancel() {
      streams.delete(self)
    },
  })
  return new Response(stream, { headers: { 'content-type': 'text/event-stream' } })
}

function ruleRoute(path: string, method: string, body: Record<string, unknown>) {
  const match = path.match(/^\/v1\/notification-rules\/([^/]+)$/)
  if (!match) return null
  const category = match[1]
  if (!CATEGORIES.includes(category)) return fail(404, 'not_found', 'notification category')
  if (method === 'DELETE') {
    delete rules[category]
    return json(defaultRule(category))
  }
  rules[category] = { ...(rules[category] ?? defaultRule(category)), ...body, category }
  return json(rules[category])
}

const startRun = () => {
  // A mock scan "finishes" a few seconds later, so the inbox shows a live event.
  setTimeout(() => emit('scan.complete', 'completion', { promptCount: prompts.length }), 3000)
  return json(
    {
      runId: crypto.randomUUID(),
      projectId: projects[0]?.id ?? '',
      promptCount: prompts.length,
      platformCount: ANSWERING.length,
      expectedMinutes: 8,
    },
    202,
  )
}

function listPrompts() {
  const paused = prompts.filter((p) => p.status === 'paused').length
  return json({ prompts, counts: { tracked: prompts.length, paused, archived: 0 } })
}

function addPrompt({ body }: Ctx) {
  const text = String(body.text)
  const found = prompts.find((p) => p.text === text)
  if (found)
    return json({ promptId: found.id, existing: true, activeCount: prompts.length, cap: -1 })
  const created = newPrompt(text, body.topic ?? null)
  prompts = [created, ...prompts]
  return json({ promptId: created.id, existing: false, activeCount: prompts.length, cap: -1 }, 201)
}

function bulkPrompts({ body }: Ctx) {
  const created = (body.prompts ?? []).map((item) => newPrompt(item.text))
  prompts = [...created, ...prompts]
  return json(
    {
      results: created.map((p) => ({ promptId: p.id, created: true })),
      activeCount: prompts.length,
      cap: -1,
    },
    201,
  )
}

function answerPage(all: Answer[], { url }: Ctx) {
  const get = (name: string) => url.searchParams.get(name)
  const limit = Number(get('limit') ?? 10)
  const offset = Number(get('cursor') ?? 0)
  const rows = all
    .filter(
      (a) =>
        (!get('platform') || a.platform === get('platform')) &&
        (get('cited') !== 'true' || a.ownDomainCited) &&
        (!get('promptId') || a.promptId === get('promptId')) &&
        (!get('sentiment') || a.sentiment === get('sentiment')) &&
        (!get('competitor') ||
          a.brandsMentioned.some((b) => !b.owned && b.name === get('competitor'))),
    )
    .sort((a, b) => b.observedAt.localeCompare(a.observedAt))
  const nextCursor = offset + limit < rows.length ? String(offset + limit) : null
  return json({
    answers: rows.slice(offset, offset + limit),
    pageInfo: {
      limit,
      hasNextPage: nextCursor !== null,
      totalCount: rows.length,
      ...(nextCursor ? { nextCursor } : {}),
    },
    nextCursor,
  })
}

function promptItem(prompt: Prompt, suffix: string | undefined, method: string, ctx: Ctx) {
  if (suffix === '/answers') return answerPage(answersFor(prompt), ctx)
  if (suffix === '/pause') {
    prompt.status = ctx.body.paused ? 'paused' : 'active'
    return json({ promptId: prompt.id, status: prompt.status })
  }
  if (method === 'PATCH') {
    prompt.text = ctx.body.text ?? prompt.text
    if (ctx.body.topic !== undefined) prompt.topic = ctx.body.topic
    return json({ promptId: prompt.id, changed: true })
  }
  if (method === 'DELETE') {
    prompts = prompts.filter((p) => p.id !== prompt.id)
    return json({ promptId: prompt.id })
  }
  return json(prompt)
}

// Cited domains: [domain, citations, answers, citations in the window before].
const SOURCES = (
  [
    ['reddit.com', 184, 121, 160],
    ['northwindcycles.com', 142, 98, 101],
    ['bikeradar.com', 120, 88, 131],
    ['canyon.com', 97, 70, 97],
    ['youtube.com', 88, 64, 52],
    ['trekbikes.com', 76, 55, 90],
    ['cyclingweekly.com', 61, 47, 0],
    ['wikipedia.org', 44, 39, 41],
    ['specialized.com', 39, 30, 22],
    ['outdoorgearlab.com', 31, 25, 35],
    ['road.cc', 22, 18, 19],
    ['bicycling.com', 17, 14, 11],
  ] as const
).map(([domain, citations, answers, previousCitations]) => ({
  domain,
  citations,
  answers,
  previousCitations,
  answerShare: Math.round((answers / 240) * 1000) / 10,
  isOwned: domain === OWNED.domain,
  category:
    domain === OWNED.domain
      ? 'own'
      : RIVALS.some((r) => r.domain === domain)
        ? 'competitor'
        : 'other',
}))

// Own-site pages: [path, ChatGPT, Claude, Perplexity citations, prompts].
const PAGES = (
  [
    ['/', 22, 15, 9, 11],
    ['/bikes/gravel/ridgeline-2', 18, 11, 6, 7],
    ['/guides/how-to-choose-a-gravel-bike', 14, 9, 8, 9],
    ['/bikes/road/aero-sl', 12, 4, 3, 5],
    ['/support/sizing', 9, 6, 0, 4],
    ['/blog/carbon-vs-aluminium', 7, 2, 5, 3],
    ['/bikes/e-bikes/commuter-e', 5, 3, 1, 3],
    ['/warranty', 3, 0, 2, 2],
    ['/blog/winter-riding-checklist', 2, 1, 0, 1],
    ['/stores', 1, 0, 0, 1],
    ['/about', 0, 1, 0, 1],
  ] as const
).map(([path, openai, claude, perplexity, promptCount]) => ({
  url: `https://${OWNED.domain}${path}`,
  citations: openai + claude + perplexity,
  answers: Math.max(1, openai + claude + perplexity - 1),
  promptCount,
  platformCitations: Object.fromEntries(
    Object.entries({ openai, claude, perplexity }).filter(([, n]) => n > 0),
  ),
}))

// Content plan: [kind, impact, status, title, why]. A research run takes 20 s here, not ten minutes.
const actions = (
  [
    [
      'new_page',
      'high',
      'suggested',
      'Publish a gravel bike sizing guide',
      'Sizing prompts cite three rival guides and none of ours.',
    ],
    [
      'outreach',
      'high',
      'suggested',
      'Ask bikeradar.com to add Northwind to its best gravel bikes list',
      'The list is cited 41 times and names every rival.',
    ],
    [
      'page_edit',
      'high',
      'in_progress',
      'Add a comparison table to the Ridgeline 2 page',
      'Answers compare frame weight, and our page has no numbers.',
    ],
    [
      'technical',
      'medium',
      'suggested',
      'Publish /llms.txt',
      'The file returns 404, so engines read the homepage only.',
    ],
    [
      'community',
      'medium',
      'suggested',
      'Answer the r/gravelcycling thread on budget frames',
      'The thread is cited 12 times and never names Northwind.',
    ],
    [
      'new_page',
      'medium',
      'done',
      'Publish a carbon vs aluminium explainer',
      'Material prompts send answers to a rival blog post.',
    ],
    [
      'outreach',
      'low',
      'dismissed',
      'Pitch cyclingweekly.com for its commuter roundup',
      'The roundup is cited in 4 answers.',
    ],
  ] as const
)
  .map(([kind, impact, status, title, why], i) => ({
    id: `00000000-0000-4000-8000-00000000000${i}`,
    kind,
    impact,
    status: status as string,
    title,
    why,
    problem: why,
    nextStep: status === 'done' ? 'Jam checks the page' : 'Copy the prompt to your agent',
    rank: i + 1,
    // The new page can go to Jam; the page edit already has a drafted change; the rest need the prompt.
    executableByJam: i === 0,
    notExecutableReason:
      i === 0
        ? null
        : i === 2
          ? 'already_drafted'
          : kind === 'technical'
            ? 'needs_github'
            : status === 'dismissed'
              ? 'closed'
              : 'not_jam_work',
    contentId: i === 2 ? `10000000-0000-4000-8000-00000000000${i}` : (null as string | null),
    targetUrl: kind === 'page_edit' ? 'https://northwind.example/bikes/ridgeline-2' : null,
    lastSeenAt: new Date(now - day).toISOString(),
  }))
  .filter(() => !empty)

const RIDGELINE = `Ridgeline 2 is our lightest gravel frame.

## Frame

Carbon monocoque frame with room for 45 mm tyres.

## Ride

Stable on loose descents and quick on tarmac.`
// Mock content: id → { state, revisions newest last }.
const contents: Record<
  string,
  {
    state: string
    revisions: {
      id: string
      title: string
      body: string
      basis: string | null
      meta?: string
      slug?: string
      source?: string
    }[]
  }
> = {
  '10000000-0000-4000-8000-000000000002': {
    state: 'drafted',
    revisions: [
      { id: 'r-ridgeline-1', title: 'Ridgeline 2', body: RIDGELINE, basis: null },
      {
        id: 'r-ridgeline-2',
        title: 'Ridgeline 2',
        basis: 'r-ridgeline-1',
        body: RIDGELINE.replace(
          'Carbon monocoque frame with room for 45 mm tyres.',
          'Carbon monocoque frame with room for 45 mm tyres.\n\n| Size | Frame weight | Stack |\n| --- | --- | --- |\n| S | 940 g | 545 mm |\n| M | 980 g | 565 mm |\n| L | 1,020 g | 590 mm |',
        ),
      },
    ],
  },
}
function revision(contentId: string, r: (typeof contents)[string]['revisions'][number]) {
  return {
    id: r.id,
    contentId,
    title: r.title,
    source: r.source ?? 'pipeline',
    basisRevisionId: r.basis,
    evidenceBundleId: null,
    findings: [],
    needsReview: false,
    createdAt: new Date(now - day).toISOString(),
    article: {
      title: r.title,
      bodyMarkdown: r.body,
      metaDescription: r.meta ?? '',
      slug: r.slug ?? r.title.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      keywords: [],
    },
  }
}
function actionDetail(a: (typeof actions)[number]) {
  return {
    ...a,
    kindLabel:
      {
        new_page: 'New page',
        page_edit: 'Page edit',
        technical: 'Technical fix',
        outreach: 'Outreach',
      }[a.kind as string] ?? 'Community',
    source: 'research',
    details: [
      a.why,
      'Rival pages answer the question in the first two sentences and cite numbers.',
    ],
    sources: [
      'https://www.bikeradar.com/advice/gravel-bike-sizing',
      'https://www.reddit.com/r/gravelcycling/',
    ],
    questions: [
      { promptId: 'p1', text: 'What size gravel bike do I need?' },
      { promptId: 'p2', text: 'Best lightweight gravel bike under $3,000' },
    ],
    history:
      a.status === 'suggested'
        ? []
        : [
            {
              id: '1',
              type: 'started',
              actor: 'user',
              at: new Date(now - day / 2).toISOString(),
              url: null,
              evidence: null,
              note: null,
            },
          ],
    check: null,
    agentPrompt: `You are improving how often AI assistants name and cite Northwind.\n\nTask: ${a.title}\n\nWhy it matters: ${a.why}\n\nWhen the work is live, report it: POST /v1/actions/${a.id}/completion with {"url": "<the page>"}.`,
    change: null,
    firstSeenAt: new Date(now - 6 * day).toISOString(),
  }
}
const research = { finishedAt: now - 5 * day, inFlightAt: 0 }
function researchState() {
  if (research.inFlightAt && Date.now() - research.inFlightAt > 20_000) {
    research.finishedAt = Date.now()
    research.inFlightAt = 0
  }
  const at = (t: number) => new Date(t).toISOString()
  return {
    state: research.inFlightAt ? 'running' : 'done',
    inFlight: research.inFlightAt
      ? { requestId: 'mock-run', kind: 'manual', requestedAt: at(research.inFlightAt) }
      : null,
    latest: {
      requestId: 'mock-latest',
      kind: 'manual',
      outcome: 'success',
      requestedAt: at(research.finishedAt),
      finishedAt: at(research.finishedAt),
    },
    manual: {
      eligible: !research.inFlightAt,
      free: true,
      credits: 0,
      blockedBy: research.inFlightAt ? 'in_progress' : null,
    },
    automaticTopUp: { eligibleNow: false, notBefore: null },
  }
}

const routes: Record<string, (ctx: Ctx) => Response> = {
  'GET /auth/me': () => json(me()),
  'GET /v1/me': () => json(me()),
  'GET /v1/notifications': ({ url }) => {
    const unread = url.searchParams.get('unread') === 'true'
    return json({
      notifications: notifications.filter((n) => !unread || !n.readAt).slice(0, 30),
      unreadCount: notifications.filter((n) => !n.readAt).length,
    })
  },
  'POST /v1/notifications/read': ({ body }) => {
    const { ids } = body
    const at = new Date().toISOString()
    for (const n of notifications) if (!n.readAt && (!ids || ids.includes(n.id))) n.readAt = at
    return new Response(null, { status: 204 })
  },
  'GET /v1/notification-rules': () =>
    json({ rules: CATEGORIES.map((c) => rules[c] ?? defaultRule(c)) }),
  'GET /v1/events/stream': eventStream,
  'PATCH /v1/me': ({ body }) => {
    userName = body.name?.trim() || null
    return json(me())
  },
  'GET /v1/api-keys': () => json({ keys: apiKeys }),
  'POST /v1/api-keys': ({ body }) => {
    const id = crypto.randomUUID()
    const key = `sk_${id.replaceAll('-', '')}`
    apiKeys.unshift({
      id,
      name: body.name ?? '',
      keyPrefix: key.slice(0, 11),
      createdAt: new Date().toISOString(),
      lastUsedAt: null,
      revokedAt: null,
    })
    return json({ id, key, keyPrefix: key.slice(0, 11) }, 201)
  },
  'GET /v1/projects': () => json({ projects }),
  'POST /v1/projects': createProject,
  'GET /v1/webhooks': () =>
    json({
      webhooks: [
        {
          id: 'wh1',
          name: 'Ops',
          url: 'https://hooks.example.com/ops',
          enabled: true,
          createdAt: new Date(now - 9 * day).toISOString(),
        },
      ],
    }),
  'GET /v1/usage': () =>
    json({
      scans_today: 2,
      scan_cap_per_day: 10,
      cost_cents_today: 84,
      cost_cents_month: 1312.5,
      entries: Array.from({ length: 8 }, (_, i) => ({
        at: new Date(now - i * 7 * 3_600_000).toISOString(),
        kind: i % 3 ? 'scan' : 'agent',
        provider: ['openai', 'gemini', 'perplexity'][i % 3],
        model: null,
        project_id: projects[0]?.id ?? null,
        cost_cents: 42 - i * 3,
      })),
    }),
  'GET /v1/brand': () => json(brandProfile()),
  'PATCH /v1/brand': ({ body }) => {
    if (body.baseVersion != null && body.baseVersion !== brand.version)
      return fail(409, 'conflict', 'The brand profile changed since you opened it. Reload it.')
    for (const field of BRAND_FIELDS) {
      const value = body[field]
      if (typeof value === 'string') brand[field] = value.trim() || null
    }
    brand.version += 1
    return json(brandProfile())
  },
  'GET /v1/brand/competitors': () => json({ competitors }),
  'POST /v1/brand/competitors': ({ body }) => {
    for (const name of body.competitors ?? []) {
      const trimmed = String(name).trim()
      if (trimmed && !competitors.some((c) => c.name === trimmed))
        competitors.push({ name: trimmed, domain: null, aliases: [], pinnedAt: null })
    }
    return json({ competitors })
  },
  'GET /v1/answers': (ctx) => answerPage(prompts.flatMap(answersFor), ctx),
  'POST /v1/visibility-runs': startRun,
  'GET /v1/analytics/overview': ({ url }) =>
    json(overview(Number(url.searchParams.get('rangeDays') ?? 30))),
  'GET /v1/analytics/prompts': promptAnalytics,
  'GET /v1/analytics/metrics': ({ url }) => {
    const metric = url.searchParams.get('metric')
    if (metric === 'sources') return json({ metric, rows: SOURCES })
    if (metric === 'pages') return json({ metric, rows: PAGES })
    return fail(400, 'bad_request', `The mock serves only sources and pages, not ${metric}.`)
  },
  'GET /v1/prompts': listPrompts,
  'POST /v1/prompts': addPrompt,
  'POST /v1/prompts/bulk': bulkPrompts,
  'GET /v1/actions': ({ url }) => {
    const wanted = url.searchParams.get('status')?.split(',')
    const countsByStatus: Record<string, number> = {}
    for (const a of actions) countsByStatus[a.status] = (countsByStatus[a.status] ?? 0) + 1
    const rows = actions.filter((a) => !wanted || wanted.includes(a.status))
    return json({
      actions: rows,
      countsByStatus,
      pageInfo: { limit: 100, hasNextPage: false, nextCursor: null, totalCount: rows.length },
    })
  },
  'GET /v1/research': () => json(researchState()),
  'POST /v1/research-requests': () => {
    if (research.inFlightAt) return fail(409, 'conflict', 'A research run is already in flight.')
    research.inFlightAt = Date.now()
    return json(
      { status: 'accepted', requestId: crypto.randomUUID(), charged: false, credits: 0 },
      202,
    )
  },
}

// Row menu transitions, one route per seeded action.
for (const a of actions)
  for (const [op, status] of [
    ['start', 'in_progress'],
    ['completion', 'done'],
    ['dismissal', 'dismissed'],
  ])
    routes[`POST /v1/actions/${a.id}/${op}`] = () => {
      a.status = status
      return json({ status })
    }

// Detail, Send to agent (Jam drafts a new page from nothing) and the content behind a change.
for (const a of actions) {
  routes[`GET /v1/actions/${a.id}`] = () => json(actionDetail(a))
  routes[`POST /v1/actions/${a.id}/executions`] = () => {
    if (!a.executableByJam)
      return fail(422, 'unprocessable', `${a.notExecutableReason}: follow agentPrompt`)
    const contentId = `10000000-0000-4000-8000-00000000000${a.rank - 1}`
    contents[contentId] = {
      state: 'drafted',
      revisions: [
        {
          id: `r-${contentId}`,
          title: 'Gravel bike sizing guide',
          basis: null,
          body: 'Pick a gravel frame by stack and reach, not by the size letter.\n\n## Size chart\n\n| Height | Size |\n| --- | --- |\n| 160–170 cm | S |\n| 170–180 cm | M |\n| 180–190 cm | L |',
        },
      ],
    }
    Object.assign(a, {
      status: 'in_progress',
      executableByJam: false,
      notExecutableReason: 'already_drafted',
      contentId,
    })
    return json(
      {
        status: 'accepted',
        work: 'draft',
        opportunityId: null,
        changeId: null,
        runId: null,
        chatUrl: null,
      },
      202,
    )
  }
}
// Destinations start empty. GitHub publishing is off in the mock, as on an API without the App key.
const destinations: { id: string; autoPublish: boolean; cadence: string }[] = []
const deliveries: Record<string, unknown[]> = {
  '10000000-0000-4000-8000-000000000002': [
    {
      id: 'd0000000-0000-4000-8000-000000000001',
      destinationId: 'e0000000-0000-4000-8000-000000000001',
      platform: 'github',
      state: 'in_review',
      automatic: false,
      createdAt: new Date(now - 2 * day).toISOString(),
      deliverAt: new Date(now - 2 * day).toISOString(),
      attemptedAt: new Date(now - 2 * day).toISOString(),
      prUrl: 'https://github.com/acme/website/pull/12',
      itemUrl: 'https://github.com/acme/website/pull/12',
    },
  ],
}
function destinationRoute(
  path: string,
  method: string,
  body: Record<string, unknown>,
): Response | null {
  if (path === '/v1/destinations') {
    if (method === 'POST') {
      const id = crypto.randomUUID()
      destinations.push({ id, autoPublish: false, cadence: 'weekly' })
      return json({ destinationId: id }, 201)
    }
    return json({
      destinations: destinations.map((d) => ({
        ...d,
        platform: 'github',
        displayName: 'GitHub',
        projectId: projects[0]?.id,
        reviewSurface: true,
        connection: null,
        createdAt: new Date(now).toISOString(),
      })),
    })
  }
  const m = path.match(/^\/v1\/destinations\/([^/]+)(\/github)?$/)
  const d = m && destinations.find((x) => x.id === m[1])
  if (!m || !d) return null
  if (m[2])
    return fail(
      400,
      'bad_request',
      'GitHub publishing is off: set OPENJAM_GITHUB_APP_ID and the app’s private key',
    )
  if (method === 'DELETE') destinations.splice(destinations.indexOf(d), 1)
  if (method === 'PATCH') Object.assign(d, body)
  return new Response(null, { status: 204 })
}
function contentRoute(
  path: string,
  method: string,
  body: Record<string, unknown>,
): Response | null {
  if (path === '/v1/content') {
    const list = Object.keys(contents).map((id) => contentItem(id).content)
    return json({
      content: list,
      pageInfo: { hasNextPage: false, limit: 100, totalCount: list.length },
    })
  }
  const m = path.match(
    /^\/v1\/content\/([^/]+)(?:\/(revisions|markdown|deliveries|destinations)(?:\/([^/]+))?)?$/,
  )
  const c = m && contents[m[1]]
  if (!m || !c) return null
  const [, id, sub, child] = m
  if (sub === 'deliveries') return json({ deliveries: deliveries[id] ?? [] })
  if (sub === 'destinations') return json({ destinations: [] })
  if (sub === 'markdown') {
    const r = revision(
      id,
      c.revisions.find((x) => x.id === child) ?? c.revisions[c.revisions.length - 1],
    )
    const a = r.article
    return new Response(
      `---\ntitle: ${a.title}\ndescription: ${a.metaDescription}\nslug: ${a.slug}\n---\n\n${a.bodyMarkdown}\n`,
      { headers: { 'content-type': 'text/markdown; charset=utf-8' } },
    )
  }
  if (sub === 'revisions' && child) {
    const r = c.revisions.find((x) => x.id === child)
    return r ? json(revision(id, r)) : fail(404, 'not_found', 'No such revision.')
  }
  if (sub === 'revisions' && method === 'POST') {
    const a = body.article as {
      title: string
      bodyMarkdown: string
      metaDescription: string
      slug: string
    }
    const revisionId = crypto.randomUUID()
    c.revisions.push({
      id: revisionId,
      title: a.title,
      body: a.bodyMarkdown,
      meta: a.metaDescription,
      slug: a.slug,
      basis: (body.basisRevisionId as string) ?? null,
      source: 'human',
    })
    return json({ revisionId }, 201)
  }
  if (sub === 'revisions')
    return json({ revisions: [...c.revisions].reverse().map((r) => revision(id, r)) })
  if (method === 'DELETE') c.state = 'discarded'
  return json(contentItem(id))
}
function contentItem(id: string) {
  const c = contents[id]
  const rev = revision(id, c.revisions[c.revisions.length - 1])
  return {
    content: {
      id,
      projectId: projects[0]?.id,
      opportunityId: null,
      createdAt: rev.createdAt,
      discardedAt: null,
      currentRevision: rev,
      state: c.state,
    },
    currentRevision: rev,
  }
}

function projectRoute(path: string, method: string, body: Record<string, unknown>) {
  const id = path.match(/^\/v1\/projects\/([^/]+)$/)?.[1]
  if (!id) return null
  const found = projects.find((p) => p.id === id)
  if (!found) return fail(404, 'not_found', 'project not found')
  if (method === 'DELETE') {
    projects = projects.filter((p) => p !== found)
    return new Response(null, { status: 204 })
  }
  const name = String(body.name ?? '').trim()
  if (method === 'PATCH' && !name)
    return fail(400, 'invalid_request', 'name must be 1 to 80 characters')
  if (method === 'PATCH') found.name = name
  return json(found)
}

function handle(request: Request, body: Body): Response {
  const url = new URL(request.url)
  const { method } = request
  if (url.pathname === '/auth/login' || url.pathname === '/auth/signup') return login()
  if (url.pathname === '/auth/logout') return logout()
  if (!(request.headers.get('cookie') ?? '').includes('mock_session=1'))
    return fail(401, 'unauthorized', 'Sign in to continue.')
  const ctx = { url, body }
  const route = routes[`${method} ${url.pathname}`]
  if (route) return route(ctx)
  const content =
    contentRoute(url.pathname, method, body as Record<string, unknown>) ??
    destinationRoute(url.pathname, method, body as Record<string, unknown>) ??
    ruleRoute(url.pathname, method, body as Record<string, unknown>) ??
    projectRoute(url.pathname, method, body as Record<string, unknown>)
  if (content) return content
  const key = url.pathname.match(/^\/v1\/api-keys\/([^/]+)$/)
  if (key && method === 'DELETE') {
    const found = apiKeys.find((k) => k.id === key[1] && !k.revokedAt)
    if (!found) return fail(404, 'not_found', 'No such api key.')
    found.revokedAt = new Date().toISOString()
    return new Response(null, { status: 204 })
  }
  const pinned = url.pathname.match(/^\/v1\/brand\/competitors\/([^/]+)$/)
  if (pinned) {
    const found = competitors.find((c) => c.name === decodeURIComponent(pinned[1]))
    if (!found) return fail(404, 'not_found', 'competitor not found')
    if (method === 'DELETE') competitors = competitors.filter((c) => c !== found)
    else found.name = String(body.name ?? found.name).trim()
    return json({ competitors })
  }
  const match = url.pathname.match(/^\/v1\/prompts\/([^/]+)(\/answers|\/pause)?$/)
  if (!match) return fail(501, 'not_implemented', 'This route is not built yet.')
  const prompt = prompts.find((p) => p.id === match[1])
  return prompt
    ? promptItem(prompt, match[2], method, ctx)
    : fail(404, 'not_found', 'No such prompt.')
}

Bun.serve({
  port,
  async fetch(request) {
    const body: Body =
      request.method === 'GET' || request.method === 'DELETE'
        ? {}
        : await request.json().catch(() => ({}))
    return handle(request, body)
  },
})
console.log(`openJam mock API on http://127.0.0.1:${port}${empty ? ' (empty workspace)' : ''}`)
