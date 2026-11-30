import { expect, test } from 'bun:test'
import { promptsCsv } from '@/routes/analytics/prompts'

const values = { rank: 1, score: 50, change: -2.5, sov: null, position: 1.5, cite: 0, answers: 4 }

test('csv quotes text, quotes formula starts and leaves missing numbers empty', () => {
  const csv = promptsCsv(
    [
      {
        segment: '=SUM(A1)',
        values,
        rows: [
          { id: '1', text: 'best "crm", tools', segment: '=SUM(A1)', values, nowMentioned: false },
        ],
      },
    ],
    ['score', 'change', 'sov'],
  )
  expect(csv).toBe(
    '"Segment","Prompt","Vis score","Scan change","SOV"\r\n"\'=SUM(A1)","best ""crm"", tools",50,-2.5,\r\n',
  )
})
