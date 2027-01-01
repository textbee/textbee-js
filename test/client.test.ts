import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Textbee, TextbeeError } from '../src/index'
import type { MessageIssueEntry } from '../src/index'

const pkg = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
) as { version: string }

const API_KEY = 'test-api-key'
const DEVICE_ID = '65f0000000000000000000aa'

let fetchMock: ReturnType<typeof vi.fn>

// Built per call, never shared: a Response body can only be read once.
function respond(status: number, body?: unknown): Response {
  return new Response(body === undefined ? '' : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function lastCall() {
  const call = fetchMock.mock.calls.at(-1)
  if (!call) {
    throw new Error('fetch was not called')
  }
  const [url, init] = call as [URL, RequestInit]
  return {
    url: url.toString(),
    method: init.method,
    headers: init.headers as Record<string, string>,
    body: init.body === undefined ? undefined : JSON.parse(init.body as string),
  }
}

function client(options: { baseUrl?: string } = {}) {
  return new Textbee({ apiKey: API_KEY, ...options })
}

beforeEach(() => {
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('sendSms', () => {
  it('posts the modern field names to the deviceless send endpoint', async () => {
    fetchMock.mockImplementation(async () => respond(200, { data: { successCount: 1 } }))

    await client().sendSms({
      message: 'Hello from textbee',
      recipients: ['+12025550123'],
    })

    const call = lastCall()
    expect(call.url).toBe('https://api.textbee.dev/api/v1/gateway/send-sms')
    expect(call.method).toBe('POST')
    expect(call.headers['x-api-key']).toBe(API_KEY)
    expect(call.body).toEqual({
      message: 'Hello from textbee',
      recipients: ['+12025550123'],
    })
    expect(call.body).not.toHaveProperty('smsBody')
    expect(call.body).not.toHaveProperty('receivers')
  })

  it('unwraps the queued response and keeps it narrowable', async () => {
    fetchMock.mockResolvedValue(
      respond(200, {
        data: {
          success: true,
          message: 'SMS added to queue for processing',
          smsBatchId: 'batch-1',
          recipientCount: 2,
        },
      }),
    )

    const result = await client().sendSms({
      message: 'queued',
      recipients: ['+12025550123', '+12025550124'],
    })

    expect('smsBatchId' in result).toBe(true)
    if ('smsBatchId' in result) {
      expect(result.smsBatchId).toBe('batch-1')
      expect(result.recipientCount).toBe(2)
    }
  })

  it('passes simSlotIndex through, including 0', async () => {
    fetchMock.mockImplementation(async () => respond(200, { data: { successCount: 1 } }))

    await client().sendSms({ message: 'a', recipients: ['+15555550123'], simSlotIndex: 0 })
    expect(lastCall().body).toEqual({
      message: 'a',
      recipients: ['+15555550123'],
      simSlotIndex: 0,
    })

    await client().sendSms({ message: 'b', recipients: ['+15555550123'], simSlotIndex: 1 })
    expect(lastCall().body.simSlotIndex).toBe(1)
  })

  it.each([
    [1, 0],
    [2, 1],
    [8, 7],
  ])('sends sim %i with the matching slot %i', async (sim, simSlotIndex) => {
    fetchMock.mockImplementation(async () => respond(200, { data: { successCount: 1 } }))

    await client().sendSms({ message: 'a', recipients: ['+15555550123'], sim })

    expect(lastCall().body).toEqual({
      message: 'a',
      recipients: ['+15555550123'],
      sim,
      simSlotIndex,
    })
  })

  it('keeps the slot the caller gives with sim, even when they disagree', async () => {
    fetchMock.mockImplementation(async () => respond(200, { data: { successCount: 1 } }))
    const send = { message: 'a', recipients: ['+15555550123'] }

    await client().sendSms({ ...send, sim: 1, simSlotIndex: 0 })
    expect(lastCall().body).toEqual({ ...send, sim: 1, simSlotIndex: 0 })

    await client().sendSms({ ...send, sim: 2, simSlotIndex: 0 })
    expect(lastCall().body).toEqual({ ...send, sim: 2, simSlotIndex: 0 })
  })

  // JSON would write NaN and Infinity as null, which the server reads as no SIM chosen
  it.each([
    [0, { sim: 0, simSlotIndex: -1 }],
    [-1, { sim: -1, simSlotIndex: -1 }],
    [9, { sim: 9, simSlotIndex: 8 }],
    [1.5, { sim: 1.5, simSlotIndex: -1 }],
    [NaN, { sim: 'NaN', simSlotIndex: -1 }],
    [Infinity, { sim: 'Infinity', simSlotIndex: -1 }],
    ['SIM 2', { sim: 'SIM 2', simSlotIndex: -1 }],
    [true, { sim: true, simSlotIndex: -1 }],
    ['2', { sim: '2', simSlotIndex: 1 }],
    [' 1 ', { sim: ' 1 ', simSlotIndex: 0 }],
    [null, { sim: null }],
    ['', { sim: '' }],
  ])('sends sim %s with the slot an older server understands or refuses', async (sim, expected) => {
    fetchMock.mockImplementation(async () => respond(200, { data: { successCount: 1 } }))
    const send = { message: 'a', recipients: ['+15555550123'] }

    await client().sendSms({ ...send, sim: sim as number })

    expect(lastCall().body).toEqual({ ...send, ...expected })
  })

  it('refuses sim on a bulk request, where it would be lost', async () => {
    await expect(
      client().sendBulkSms({
        messages: [{ message: 'a', recipients: ['+15555550123'] }],
        sim: 2,
      } as never),
    ).rejects.toThrow(TypeError)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('sends both simSlotIndex and simSubscriptionId when both are given', async () => {
    fetchMock.mockImplementation(async () => respond(200, { data: { successCount: 1 } }))

    await client().sendSms({
      message: 'both',
      recipients: ['+15555550123'],
      simSlotIndex: 1,
      simSubscriptionId: 2,
    })

    expect(lastCall().body).toMatchObject({ simSlotIndex: 1, simSubscriptionId: 2 })
  })

  it('omits every SIM field when no SIM option is given', async () => {
    fetchMock.mockImplementation(async () => respond(200, { data: { successCount: 1 } }))

    await client().sendSms({ message: 'none', recipients: ['+15555550123'] })

    const keys = Object.keys(lastCall().body)
    expect(keys).not.toContain('sim')
    expect(keys).not.toContain('simSlotIndex')
    expect(keys).not.toContain('simSubscriptionId')
  })

  it('passes optional fields through and omits them entirely when unset', async () => {
    fetchMock.mockImplementation(async () => respond(200, { data: { successCount: 1 } }))

    await client().sendSms({
      message: 'with options',
      recipients: ['+12025550123'],
      deviceId: DEVICE_ID,
      simSubscriptionId: 2,
    })

    expect(lastCall().body).toEqual({
      message: 'with options',
      recipients: ['+12025550123'],
      deviceId: DEVICE_ID,
      simSubscriptionId: 2,
    })

    await client().sendSms({ message: 'bare', recipients: ['+12025550123'] })

    const keys = Object.keys(lastCall().body)
    expect(keys).not.toContain('deviceId')
    expect(keys).not.toContain('simSlotIndex')
    expect(keys).not.toContain('simSubscriptionId')
    expect(keys).not.toContain('scheduledAt')
  })

  it('serializes a Date scheduledAt and does not enforce the documented 72 hour maximum', async () => {
    fetchMock.mockImplementation(async () => respond(200, { data: { successCount: 1 } }))

    // Well beyond 72 hours. The maximum is documentation, not client validation,
    // so the SDK must forward it and let the API decide.
    const farFuture = new Date('2099-01-02T03:04:05.000Z')

    await client().sendSms({
      message: 'later',
      recipients: ['+12025550123'],
      scheduledAt: farFuture,
    })

    expect(lastCall().body.scheduledAt).toBe('2099-01-02T03:04:05.000Z')
  })
})

describe('sendSms with a template', () => {
  it('sends templateId, variables and strictVariables and no message', async () => {
    fetchMock.mockImplementation(async () => respond(200, { data: { successCount: 1 } }))

    await client().sendSms({
      recipients: ['+15555550123'],
      templateId: 'tpl-1',
      variables: { name: 'Ana', count: 3, vip: true, note: null },
      strictVariables: true,
    })

    expect(lastCall().body).toEqual({
      recipients: ['+15555550123'],
      templateId: 'tpl-1',
      variables: { name: 'Ana', count: 3, vip: true, note: null },
      strictVariables: true,
    })
  })

  it('sends strictVariables false as given', async () => {
    fetchMock.mockImplementation(async () => respond(200, { data: { successCount: 1 } }))

    await client().sendSms({ recipients: ['+15555550123'], templateId: 'tpl-1', strictVariables: false })

    expect(lastCall().body).toEqual({
      recipients: ['+15555550123'],
      templateId: 'tpl-1',
      strictVariables: false,
    })
  })

  it('sends no template fields on a plain send', async () => {
    fetchMock.mockImplementation(async () => respond(200, { data: { successCount: 1 } }))

    await client().sendSms({ message: 'plain', recipients: ['+15555550123'] })

    expect(lastCall().body).toEqual({ message: 'plain', recipients: ['+15555550123'] })
  })
})

describe('templates', () => {
  const template = {
    id: 'tpl-1',
    name: 'Order ready',
    body: 'Hi {{ name | there }}, order {{ order_id }} is ready',
    variables: ['name', 'order_id'],
    lastUsedAt: null,
    useCount: 0,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  }

  it('lists templates with paging and search, and returns data and meta', async () => {
    const page = { data: [template], meta: { page: 2, limit: 10, total: 11, totalPages: 2 } }
    fetchMock.mockImplementation(async () => respond(200, page))

    const result = await client().listTemplates({ page: 2, limit: 10, search: 'order' })

    const call = lastCall()
    expect(call.method).toBe('GET')
    expect(call.url).toBe(
      'https://api.textbee.dev/api/v1/gateway/templates?page=2&limit=10&search=order',
    )
    expect(call.body).toBeUndefined()
    expect(result).toEqual(page)
  })

  it('lists templates with no query when no options are given', async () => {
    fetchMock.mockImplementation(async () =>
      respond(200, { data: [], meta: { page: 1, limit: 100, total: 0, totalPages: 0 } }),
    )

    await client().listTemplates()

    expect(lastCall().url).toBe('https://api.textbee.dev/api/v1/gateway/templates')
  })

  it('creates a template and unwraps data', async () => {
    fetchMock.mockImplementation(async () => respond(201, { data: template }))

    const result = await client().createTemplate({ name: template.name, body: template.body })

    const call = lastCall()
    expect(call.method).toBe('POST')
    expect(call.url).toBe('https://api.textbee.dev/api/v1/gateway/templates')
    expect(call.body).toEqual({ name: template.name, body: template.body })
    expect(result).toEqual(template)
  })

  it('updates only the given fields', async () => {
    fetchMock.mockImplementation(async () => respond(200, { data: { ...template, name: 'New' } }))

    const result = await client().updateTemplate('tpl/1', { name: 'New' })

    const call = lastCall()
    expect(call.method).toBe('PATCH')
    expect(call.url).toBe('https://api.textbee.dev/api/v1/gateway/templates/tpl%2F1')
    expect(call.body).toEqual({ name: 'New' })
    expect(result.name).toBe('New')
  })

  it('deletes a template and resolves with nothing on 204', async () => {
    fetchMock.mockImplementation(async () => new Response(null, { status: 204 }))

    await expect(client().deleteTemplate('tpl-1')).resolves.toBeUndefined()

    const call = lastCall()
    expect(call.method).toBe('DELETE')
    expect(call.url).toBe('https://api.textbee.dev/api/v1/gateway/templates/tpl-1')
  })

  it('throws TextbeeError with the limit details on a full account', async () => {
    const body = {
      message: 'Your plan allows up to 1 template and you have 1.',
      hasReachedLimit: true,
      templateLimit: 1,
      templateCount: 1,
    }
    fetchMock.mockImplementation(async () => respond(400, body))

    const error = await client()
      .createTemplate({ name: 'Second', body: 'Hi' })
      .catch((e: unknown) => e)

    expect(error).toBeInstanceOf(TextbeeError)
    expect((error as TextbeeError).status).toBe(400)
    expect((error as TextbeeError).message).toBe(body.message)
    expect((error as TextbeeError).body).toEqual(body)
  })
})

describe('idempotency keys', () => {
  it('sends idempotencyKey as a header on sendSms, never in the body', async () => {
    fetchMock.mockImplementation(async () => respond(200, { data: { successCount: 1 } }))

    await client().sendSms({ message: 'Hi', recipients: ['+15555550123'], idempotencyKey: 'key-1' })

    const call = lastCall()
    expect(call.headers['idempotency-key']).toBe('key-1')
    expect(call.body).toEqual({ message: 'Hi', recipients: ['+15555550123'] })
  })

  it('sends no idempotency header when no key is given', async () => {
    fetchMock.mockImplementation(async () => respond(200, { data: { successCount: 1 } }))

    await client().sendSms({ message: 'Hi', recipients: ['+15555550123'] })

    expect(lastCall().headers['idempotency-key']).toBeUndefined()
  })
})

describe('sendBulkSms', () => {
  it('posts each entry with its own text and recipients', async () => {
    const result = { success: true, message: 'queued', smsBatchId: 'b1', recipientCount: 3 }
    fetchMock.mockImplementation(async () => respond(200, { data: result }))

    const response = await client().sendBulkSms({
      deviceId: DEVICE_ID,
      messageTemplate: 'December promo',
      idempotencyKey: 'bulk-1',
      messages: [
        { message: 'Hi Ana', recipients: ['+15555550123'] },
        {
          message: 'Hi Ben',
          recipients: ['+15555550124', '+15555550125'],
          simSlotIndex: 1,
          scheduledAt: new Date('2027-01-01T09:00:00.000Z'),
        },
      ],
    })

    const call = lastCall()
    expect(call.method).toBe('POST')
    expect(call.url).toBe('https://api.textbee.dev/api/v1/gateway/send-bulk-sms')
    expect(call.headers['idempotency-key']).toBe('bulk-1')
    expect(call.body).toEqual({
      deviceId: DEVICE_ID,
      messageTemplate: 'December promo',
      messages: [
        { message: 'Hi Ana', recipients: ['+15555550123'] },
        {
          message: 'Hi Ben',
          recipients: ['+15555550124', '+15555550125'],
          simSlotIndex: 1,
          scheduledAt: '2027-01-01T09:00:00.000Z',
        },
      ],
    })
    expect(response).toEqual(result)
  })

  it('sends sim with its slot on each entry', async () => {
    fetchMock.mockImplementation(async () => respond(200, { data: { successCount: 3 } }))

    await client().sendBulkSms({
      messages: [
        { message: 'Hi Ana', recipients: ['+15555550123'], sim: 1 },
        { message: 'Hi Ben', recipients: ['+15555550124'], sim: 2 },
        { message: 'Hi Cy', recipients: ['+15555550125'], sim: 0 },
      ],
    })

    expect(lastCall().body).toEqual({
      messages: [
        { message: 'Hi Ana', recipients: ['+15555550123'], sim: 1, simSlotIndex: 0 },
        { message: 'Hi Ben', recipients: ['+15555550124'], sim: 2, simSlotIndex: 1 },
        { message: 'Hi Cy', recipients: ['+15555550125'], sim: 0, simSlotIndex: -1 },
      ],
    })
  })
})

describe('conversations', () => {
  const conversation = {
    contact: '+15555550123',
    lastMessage: {
      id: 'm1',
      message: 'See you',
      direction: 'received',
      status: 'received',
      createdAt: '2026-12-15T10:00:00.000Z',
      deviceId: DEVICE_ID,
    },
    unread: true,
  }

  it('lists conversations with filters and returns the page as is', async () => {
    const page = { data: [conversation], nextCursor: 'c2', hasMore: true }
    fetchMock.mockImplementation(async () => respond(200, page))

    const result = await client().listConversations({
      search: '555',
      deviceIds: ['d1', 'd2'],
      limit: 20,
      cursor: 'c1',
    })

    expect(lastCall().url).toBe(
      'https://api.textbee.dev/api/v1/gateway/conversations?search=555&deviceIds=d1%2Cd2&limit=20&cursor=c1',
    )
    expect(result).toEqual(page)
  })

  it('iterates every page until hasMore is false', async () => {
    fetchMock
      .mockImplementationOnce(async () => respond(200, { data: [conversation], nextCursor: 'c2', hasMore: true }))
      .mockImplementationOnce(async () =>
        respond(200, { data: [{ ...conversation, contact: '+15555550124' }], nextCursor: null, hasMore: false }),
      )

    const contacts: string[] = []
    for await (const c of client().iterateConversations({ limit: 1 })) contacts.push(c.contact)

    expect(contacts).toEqual(['+15555550123', '+15555550124'])
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(lastCall().url).toContain('cursor=c2')
  })

  it('returns the unread count', async () => {
    fetchMock.mockImplementation(async () => respond(200, { data: { count: 4 } }))

    await expect(client().getUnreadConversationCount()).resolves.toBe(4)
    expect(lastCall().url).toBe('https://api.textbee.dev/api/v1/gateway/conversations/unread-count')
  })

  it('marks a conversation read, with readAt as ISO text when given', async () => {
    fetchMock.mockImplementation(async () => new Response(null, { status: 204 }))

    await expect(
      client().markConversationRead('+15555550123', new Date('2026-12-15T10:00:00.000Z')),
    ).resolves.toBeUndefined()
    expect(lastCall().method).toBe('POST')
    expect(lastCall().url).toBe('https://api.textbee.dev/api/v1/gateway/conversations/read')
    expect(lastCall().body).toEqual({ contact: '+15555550123', readAt: '2026-12-15T10:00:00.000Z' })

    await client().markConversationRead('+15555550123')
    expect(lastCall().body).toEqual({ contact: '+15555550123' })
  })

  it('filters messages by contact', async () => {
    fetchMock.mockImplementation(async () => respond(200, { data: [], meta: { limit: 50 } }))

    await client().getMessages({ contact: '+15555550123' })

    expect(lastCall().url).toBe('https://api.textbee.dev/api/v1/gateway/messages?contact=%2B15555550123')
  })
})

describe('bulk jobs', () => {
  const job = {
    id: 'job/1',
    status: 'paused',
    deviceId: DEVICE_ID,
    totalRows: 3,
    validRows: 2,
    duplicateRows: 0,
    invalidRows: 1,
    queuedCount: 1,
    sentCount: 1,
    deliveredCount: 0,
    failedCount: 0,
    unknownCount: 0,
    cancelledCount: 0,
    createdAt: '2026-12-15T10:00:00.000Z',
    scheduledAt: null,
    startedAt: '2026-12-15T10:01:00.000Z',
    pausedAt: '2026-12-15T10:02:00.000Z',
    completedAt: null,
    cancelledAt: null,
    smsBatchId: 'b1',
    error: null,
    messageTemplate: 'Hi {{ name }}',
    unknownVariables: [],
    strictVariables: false,
  }

  it('creates a draft with the text and options', async () => {
    fetchMock.mockImplementation(async () => respond(201, { id: 'job1', status: 'draft' }))

    const result = await client().createBulkJob({
      messageTemplate: 'Hi {{ name | there }}',
      deviceId: DEVICE_ID,
      simSlotIndex: 0,
      scheduledAt: new Date('2027-01-01T09:00:00.000Z'),
      strictVariables: true,
    })

    const call = lastCall()
    expect(call.method).toBe('POST')
    expect(call.url).toBe('https://api.textbee.dev/api/v1/gateway/bulk-jobs')
    expect(call.body).toEqual({
      messageTemplate: 'Hi {{ name | there }}',
      deviceId: DEVICE_ID,
      simSlotIndex: 0,
      scheduledAt: '2027-01-01T09:00:00.000Z',
      strictVariables: true,
    })
    expect(result).toEqual({ id: 'job1', status: 'draft' })
  })

  it('creates a draft with sim and its slot', async () => {
    fetchMock.mockImplementation(async () => respond(201, { id: 'job1', status: 'draft' }))

    await client().createBulkJob({ messageTemplate: 'Hi', sim: 2 })

    expect(lastCall().body).toEqual({ messageTemplate: 'Hi', sim: 2, simSlotIndex: 1 })
  })

  it('creates a draft from a saved template', async () => {
    fetchMock.mockImplementation(async () => respond(201, { id: 'job1', status: 'draft' }))

    await client().createBulkJob({ templateId: 'tpl-1' })

    expect(lastCall().body).toEqual({ templateId: 'tpl-1' })
  })

  it('adds rows and returns the counts', async () => {
    const counts = { accepted: 1, duplicates: 0, invalid: [{ index: 1, reason: 'Not a phone number' }], totalRows: 2 }
    fetchMock.mockImplementation(async () => respond(200, counts))

    const result = await client().addBulkJobRows('job/1', [
      { phone: '+15555550123', vars: { name: 'Ana', visits: 3 } },
      { phone: 'nope' },
    ])

    const call = lastCall()
    expect(call.url).toBe('https://api.textbee.dev/api/v1/gateway/bulk-jobs/job%2F1/rows')
    expect(call.body).toEqual({
      rows: [{ phone: '+15555550123', vars: { name: 'Ana', visits: 3 } }, { phone: 'nope' }],
    })
    expect(result).toEqual(counts)
  })

  it('starts a job and returns the batch id', async () => {
    const started = { id: 'job1', status: 'queued', smsBatchId: 'b1' }
    fetchMock.mockImplementation(async () => respond(202, started))

    await expect(client().startBulkJob('job1')).resolves.toEqual(started)
    expect(lastCall().method).toBe('POST')
    expect(lastCall().url).toBe('https://api.textbee.dev/api/v1/gateway/bulk-jobs/job1/start')
    expect(lastCall().body).toBeUndefined()
  })

  it('lists jobs with page, limit and status', async () => {
    const page = { data: [job], meta: { page: 1, limit: 10, total: 1, totalPages: 1 } }
    fetchMock.mockImplementation(async () => respond(200, page))

    await expect(client().listBulkJobs({ page: 1, limit: 10, status: 'paused' })).resolves.toEqual(page)
    expect(lastCall().url).toBe(
      'https://api.textbee.dev/api/v1/gateway/bulk-jobs?page=1&limit=10&status=paused',
    )
  })

  it('getBulkJob fetches the job and unwraps data', async () => {
    fetchMock.mockImplementation(async () => respond(200, { data: job }))

    const result = await client().getBulkJob('job/1')

    expect(lastCall().method).toBe('GET')
    expect(lastCall().url).toBe('https://api.textbee.dev/api/v1/gateway/bulk-jobs/job%2F1')
    expect(lastCall().body).toBeUndefined()
    expect(result).toEqual(job)
  })

  it('pauseBulkJob posts to pause and returns the paused job', async () => {
    fetchMock.mockImplementation(async () => respond(200, { data: job }))

    const result = await client().pauseBulkJob('job/1')

    expect(lastCall().method).toBe('POST')
    expect(lastCall().url).toBe('https://api.textbee.dev/api/v1/gateway/bulk-jobs/job%2F1/pause')
    expect(lastCall().body).toBeUndefined()
    expect(result.status).toBe('paused')
  })

  it('resumeBulkJob posts to resume and returns the job', async () => {
    fetchMock.mockImplementation(async () => respond(200, { data: { ...job, status: 'running', pausedAt: null } }))

    const result = await client().resumeBulkJob('job/1')

    expect(lastCall().method).toBe('POST')
    expect(lastCall().url).toBe('https://api.textbee.dev/api/v1/gateway/bulk-jobs/job%2F1/resume')
    expect(result.status).toBe('running')
  })

  it('cancelBulkJob posts to cancel and returns the cancelled job', async () => {
    const cancelled = { ...job, status: 'cancelled', cancelledCount: 1, cancelledAt: '2026-12-15T10:03:00.000Z' }
    fetchMock.mockImplementation(async () => respond(200, { data: cancelled }))

    const result = await client().cancelBulkJob('job/1')

    expect(lastCall().method).toBe('POST')
    expect(lastCall().url).toBe('https://api.textbee.dev/api/v1/gateway/bulk-jobs/job%2F1/cancel')
    expect(result).toEqual(cancelled)
  })

  it('throws TextbeeError with status 404 for an unknown job', async () => {
    fetchMock.mockImplementation(async () => respond(404, { message: 'Bulk job not found' }))

    const error = await client().getBulkJob('nope').catch((e: unknown) => e)

    expect(error).toBeInstanceOf(TextbeeError)
    expect((error as TextbeeError).status).toBe(404)
  })

  it('throws TextbeeError when a job cannot start', async () => {
    fetchMock.mockImplementation(async () => respond(409, { message: 'Job is not a draft' }))

    const error = await client().startBulkJob('job1').catch((e: unknown) => e)

    expect(error).toBeInstanceOf(TextbeeError)
    expect((error as TextbeeError).status).toBe(409)
    expect((error as TextbeeError).message).toBe('Job is not a draft')
  })
})

describe('account stats and usage', () => {
  it('returns the account totals', async () => {
    const stats = { totalSentSMSCount: 10, totalReceivedSMSCount: 4, totalDeviceCount: 1, totalApiKeyCount: 2 }
    fetchMock.mockImplementation(async () => respond(200, { data: stats }))

    await expect(client().getStats()).resolves.toEqual(stats)
    expect(lastCall().url).toBe('https://api.textbee.dev/api/v1/gateway/stats')
  })

  it('returns the usage as the API sends it', async () => {
    const usage = {
      plan: { name: 'pro', interval: 'monthly', price: { amount: 999, currency: 'usd' } },
      status: 'active',
      renewsAt: '2027-01-01T00:00:00.000Z',
      endsAt: null,
      paymentHold: false,
      messages: {
        today: { used: 3, limit: 1000, remaining: 997 },
        period: {
          used: 30,
          limit: 5000,
          remaining: 4970,
          startedAt: '2026-12-01T00:00:00.000Z',
          resetsAt: '2027-01-01T00:00:00.000Z',
        },
      },
      bulkSendLimit: -1,
      devices: { used: 1, limit: 5 },
      webhooks: { used: 0, limit: 10 },
      templates: { used: 2, limit: 100 },
    }
    fetchMock.mockImplementation(async () => respond(200, usage))

    await expect(client().getUsage()).resolves.toEqual(usage)
    expect(lastCall().url).toBe('https://api.textbee.dev/api/v1/billing/usage')
  })
})

describe('webhooks', () => {
  const webhook = {
    _id: 'wh/1',
    name: 'Orders',
    isActive: true,
    events: ['MESSAGE_RECEIVED'],
    deliveryUrl: 'https://example.com/hook',
    signingSecret: 'a-secret-of-twenty-chars',
    successfulDeliveryCount: 0,
    deliveryFailureCount: 0,
    deliveryAttemptCount: 0,
    signatureVersion: 2,
    createdAt: '2026-12-15T10:00:00.000Z',
    updatedAt: '2026-12-15T10:00:00.000Z',
  }

  it('lists and gets webhooks', async () => {
    fetchMock.mockImplementation(async () => respond(200, { data: [webhook] }))
    await expect(client().listWebhooks()).resolves.toEqual([webhook])
    expect(lastCall().url).toBe('https://api.textbee.dev/api/v1/webhooks')

    fetchMock.mockImplementation(async () => respond(200, { data: webhook }))
    await expect(client().getWebhook('wh/1')).resolves.toEqual(webhook)
    expect(lastCall().url).toBe('https://api.textbee.dev/api/v1/webhooks/wh%2F1')
  })

  it('creates a webhook with the given fields', async () => {
    fetchMock.mockImplementation(async () => respond(201, { data: webhook }))

    await client().createWebhook({
      deliveryUrl: 'https://example.com/hook',
      signingSecret: 'a-secret-of-twenty-chars',
      events: ['MESSAGE_RECEIVED'],
      name: 'Orders',
    })

    expect(lastCall().method).toBe('POST')
    expect(lastCall().body).toEqual({
      deliveryUrl: 'https://example.com/hook',
      signingSecret: 'a-secret-of-twenty-chars',
      events: ['MESSAGE_RECEIVED'],
      name: 'Orders',
    })
  })

  it('updates only the given fields', async () => {
    fetchMock.mockImplementation(async () => respond(200, { data: { ...webhook, isActive: false } }))

    const result = await client().updateWebhook('wh/1', { isActive: false, deviceIds: [] })

    expect(lastCall().method).toBe('PATCH')
    expect(lastCall().url).toBe('https://api.textbee.dev/api/v1/webhooks/wh%2F1')
    expect(lastCall().body).toEqual({ isActive: false, deviceIds: [] })
    expect(result.isActive).toBe(false)
  })

  it('deletes a webhook', async () => {
    fetchMock.mockImplementation(async () => respond(200, { data: { success: true } }))

    await expect(client().deleteWebhook('wh/1')).resolves.toBeUndefined()
    expect(lastCall().method).toBe('DELETE')
    expect(lastCall().url).toBe('https://api.textbee.dev/api/v1/webhooks/wh%2F1')
  })

  it('lists deliveries with filters and unwraps the page', async () => {
    const page = {
      data: [
        {
          _id: 'n1',
          webhookSubscription: 'wh1',
          event: 'MESSAGE_RECEIVED',
          payload: { message: 'Hi' },
          computedStatus: 'failed',
          deliveryAttemptCount: 10,
          httpStatusCode: 500,
          createdAt: '2026-12-15T10:00:00.000Z',
        },
      ],
      meta: { page: 1, limit: 10, total: 1, totalPages: 1 },
    }
    fetchMock.mockImplementation(async () => respond(200, { data: page }))

    const result = await client().listWebhookDeliveries({
      status: 'failed',
      eventType: 'MESSAGE_RECEIVED',
      webhookId: 'wh1',
      start: new Date('2026-12-01T00:00:00.000Z'),
      end: '2026-12-16T00:00:00Z',
    })

    expect(lastCall().url).toBe(
      'https://api.textbee.dev/api/v1/webhooks/notifications?status=failed&eventType=MESSAGE_RECEIVED&webhookSubscriptionId=wh1&start=2026-12-01T00%3A00%3A00.000Z&end=2026-12-16T00%3A00%3A00Z',
    )
    expect(result).toEqual(page)
  })
})

describe('errors', () => {
  it('maps a 400 body to TextbeeError', async () => {
    fetchMock.mockResolvedValue(
      respond(400, { success: false, error: 'Failed to send SMS' }),
    )

    await expect(
      client().sendSms({ message: 'x', recipients: ['+12025550123'] }),
    ).rejects.toMatchObject({
      name: 'TextbeeError',
      status: 400,
      message: 'Failed to send SMS',
    })
  })

  it('maps a 401 body to TextbeeError', async () => {
    fetchMock.mockImplementation(async () => respond(401, { error: 'Unauthorized' }))

    const error = await client()
      .getDevices()
      .catch((e: unknown) => e)

    expect(error).toBeInstanceOf(TextbeeError)
    expect((error as TextbeeError).status).toBe(401)
    expect((error as TextbeeError).message).toBe('Unauthorized')
    expect((error as TextbeeError).body).toEqual({ error: 'Unauthorized' })
  })

  it('prefers message over the reason phrase in framework errors', async () => {
    fetchMock.mockImplementation(async () =>
      respond(404, {
        statusCode: 404,
        message: 'Cannot GET /sms/gateway/devices',
        error: 'Not Found',
      }),
    )
    await expect(client().getDevices()).rejects.toMatchObject({
      status: 404,
      message: 'Cannot GET /sms/gateway/devices',
    })

    fetchMock.mockImplementation(async () =>
      respond(400, {
        statusCode: 400,
        message: ['recipients must be an array', 'message should not be empty'],
        error: 'Bad Request',
      }),
    )
    await expect(client().getDevices()).rejects.toMatchObject({
      message: 'recipients must be an array; message should not be empty',
    })
  })

  it('falls back to the status when the body carries no error text', async () => {
    fetchMock.mockImplementation(
      async () => new Response('<html>gateway</html>', { status: 502 }),
    )

    await expect(client().getDevices()).rejects.toMatchObject({
      status: 502,
      message: 'HTTP 502',
    })
  })
})

describe('client headers', () => {
  it('identifies the sdk and its version on every request', async () => {
    fetchMock.mockImplementation(async () => respond(200, { data: [] }))

    await client().getDevices()

    const expected = `textbee-js/${pkg.version}`
    expect(lastCall().headers['user-agent']).toBe(expected)
    expect(lastCall().headers['x-sdk-client']).toBe(expected)
  })

  it('puts a client name ahead of the sdk', async () => {
    fetchMock.mockImplementation(async () => respond(200, { data: [] }))

    await new Textbee({
      apiKey: API_KEY,
      clientName: ' my-tool/1.2.0  host/2.0.0-beta.1 ',
    }).getDevices()

    const expected = `my-tool/1.2.0 host/2.0.0-beta.1 textbee-js/${pkg.version}`
    expect(lastCall().headers['user-agent']).toBe(expected)
    expect(lastCall().headers['x-sdk-client']).toBe(expected)
  })

  it.each(['', 'my tool', 'my-tool', 'a/1 b/2 c/3 d/4 e/5', 'my-tool/1.0\nx: y'])(
    'rejects the client name %j',
    (clientName) => {
      expect(() => new Textbee({ apiKey: API_KEY, clientName })).toThrow(TypeError)
    },
  )
})

describe('response envelopes', () => {
  it('returns getMessages as { data, meta } because it has no outer wrapper', async () => {
    const page = {
      data: [
        {
          _id: 'sms-1',
          message: 'hi',
          type: 'RECEIVED',
          direction: 'received',
          status: 'received',
        },
      ],
      meta: { page: 1, limit: 50, total: 1, totalPages: 1, nextCursor: null, hasMore: false },
    }
    fetchMock.mockImplementation(async () => respond(200, page))

    const result = await client().getMessages({
      deviceIds: ['dev-a', 'dev-b'],
      smsBatchId: 'batch-1',
      direction: 'received',
      status: 'received',
      from: new Date('2026-08-01T00:00:00.000Z'),
      to: '2026-09-01T00:00:00Z',
      order: 'asc',
      limit: 50,
    })

    expect(result).toEqual(page)

    const url = new URL(lastCall().url)
    expect(url.pathname).toBe('/api/v1/gateway/messages')
    expect(url.searchParams.get('deviceIds')).toBe('dev-a,dev-b')
    expect(url.searchParams.get('smsBatchId')).toBe('batch-1')
    expect(url.searchParams.get('direction')).toBe('received')
    expect(url.searchParams.get('status')).toBe('received')
    // Dates serialize to the explicit-timezone form the API requires
    expect(url.searchParams.get('from')).toBe('2026-08-01T00:00:00.000Z')
    expect(url.searchParams.get('to')).toBe('2026-09-01T00:00:00Z')
    expect(url.searchParams.get('order')).toBe('asc')
    expect(url.searchParams.get('type')).toBeNull()
  })

  it('types issueHistory on a message that failed and later succeeded', async () => {
    const entry: MessageIssueEntry = {
      code: 'FCM_SEND_FAILED',
      message: 'push failed',
      at: '2026-10-01T10:00:00.000Z',
      source: 'push',
      backfilled: true,
    }
    const page = {
      data: [{ _id: 'sms-2', message: 'hi', type: 'SENT', status: 'sent', issueHistory: [entry] }],
      meta: {},
    }
    fetchMock.mockImplementation(async () => respond(200, page))

    const result = await client().getMessages()

    expect(result.data[0]?.issueHistory).toEqual([entry])
  })

  it('sends no query at all for a bare account-level getMessages()', async () => {
    fetchMock.mockImplementation(async () => respond(200, { data: [], meta: {} }))

    await client().getMessages()

    const url = new URL(lastCall().url)
    expect(url.pathname).toBe('/api/v1/gateway/messages')
    expect(url.search).toBe('')
  })

  it('iterateMessages follows nextCursor to the end and then stops', async () => {
    const pages = [
      {
        data: [{ _id: 'a' }, { _id: 'b' }],
        meta: { page: 1, limit: 2, total: 5, totalPages: 3, nextCursor: 'cur-1', hasMore: true },
      },
      {
        data: [{ _id: 'c' }, { _id: 'd' }],
        meta: { limit: 2, nextCursor: 'cur-2', hasMore: true },
      },
      {
        data: [{ _id: 'e' }],
        meta: { limit: 2, nextCursor: null, hasMore: false },
      },
    ]
    fetchMock.mockImplementation(async () => respond(200, pages[fetchMock.mock.calls.length - 1]))

    const seen: string[] = []
    for await (const message of client().iterateMessages({ order: 'asc' })) {
      seen.push(message._id)
    }

    expect(seen).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(fetchMock).toHaveBeenCalledTimes(3)
    // First call opens without a cursor; later calls carry the returned one
    const cursors = fetchMock.mock.calls.map(
      (call) => new URL(String(call?.[0])).searchParams.get('cursor'),
    )
    expect(cursors).toEqual([null, 'cur-1', 'cur-2'])
  })

  it('iterateMessages stops early when the consumer breaks out', async () => {
    fetchMock.mockImplementation(async () =>
      respond(200, {
        data: [{ _id: 'a' }, { _id: 'b' }],
        meta: { limit: 2, nextCursor: 'cur-1', hasMore: true },
      }),
    )

    for await (const message of client().iterateMessages()) {
      void message
      break
    }

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('unwraps the nested getSmsBatch envelope', async () => {
    fetchMock.mockResolvedValue(
      respond(200, {
        data: {
          batch: { _id: 'batch-1', successCount: 1, failureCount: 0 },
          messages: [{ _id: 'sms-1' }],
        },
      }),
    )

    const result = await client().getSmsBatch(DEVICE_ID, 'batch-1')

    expect(result.batch._id).toBe('batch-1')
    expect(result.messages).toHaveLength(1)
  })

  it('unwraps the plain { data } envelope for getSms and getDevice', async () => {
    fetchMock.mockImplementation(async () => respond(200, { data: { _id: 'sms-1', status: 'delivered' } }))
    await expect(client().getSms(DEVICE_ID, 'sms-1')).resolves.toMatchObject({
      status: 'delivered',
    })

    fetchMock.mockImplementation(async () => respond(200, { data: { _id: DEVICE_ID, enabled: true } }))
    await expect(client().getDevice(DEVICE_ID)).resolves.toMatchObject({
      _id: DEVICE_ID,
    })
  })

  it('posts to set-default without a body', async () => {
    fetchMock.mockImplementation(async () => respond(200, { data: { _id: DEVICE_ID, isDefault: true } }))

    const result = await client().setDefaultDevice(DEVICE_ID)

    expect(lastCall().method).toBe('POST')
    expect(lastCall().url).toBe(
      `https://api.textbee.dev/api/v1/gateway/devices/${DEVICE_ID}/set-default`,
    )
    expect(result.isDefault).toBe(true)
  })
})

describe('options', () => {
  it('strips trailing slashes from a custom baseUrl', async () => {
    fetchMock.mockImplementation(async () => respond(200, { data: [] }))

    await client({ baseUrl: 'http://localhost:3001/api/v1/' }).getDevices()

    expect(lastCall().url).toBe('http://localhost:3001/api/v1/gateway/devices')
  })

  // Same cases as textbee-mcp's normalizeBaseUrl, so all clients agree.
  it.each([
    [undefined, 'https://api.textbee.dev/api/v1'],
    ['', 'https://api.textbee.dev/api/v1'],
    ['  ', 'https://api.textbee.dev/api/v1'],
    ['https://sms.example.com', 'https://sms.example.com/api/v1'],
    ['https://sms.example.com/', 'https://sms.example.com/api/v1'],
    ['https://sms.example.com/api/v1', 'https://sms.example.com/api/v1'],
    ['https://sms.example.com/api/v1/', 'https://sms.example.com/api/v1'],
    ['https://sms.example.com/textbee/api/v1', 'https://sms.example.com/textbee/api/v1'],
    // A subpath deployment gets /api/v1 added after its prefix.
    ['https://sms.example.com/textbee', 'https://sms.example.com/textbee/api/v1'],
    ['https://example.com/sms/', 'https://example.com/sms/api/v1'],
    ['https://api.textbee.dev/api/v1/gateway/send-sms', 'https://api.textbee.dev/api/v1'],
    ['api.textbee.dev', 'https://api.textbee.dev/api/v1'],
    ['localhost:3001', 'https://localhost:3001/api/v1'],
    ['http://localhost:3001', 'http://localhost:3001/api/v1'],
    ['http://127.0.0.1:3001/api/v1', 'http://127.0.0.1:3001/api/v1'],
    ['http://[::1]:3001', 'http://[::1]:3001/api/v1'],
    ['http://sms.example.com', 'http://sms.example.com/api/v1'],
    ['https://sms.example.com/API/V1', 'https://sms.example.com/api/v1'],
    ['https://sms.example.com/v1', 'https://sms.example.com/v1/api/v1'],
    ['https://example.com/my app/api/v1', 'https://example.com/my%20app/api/v1'],
    ['https://b\u00fccher.example', 'https://xn--bcher-kva.example/api/v1'],
    ['HTTPS://SMS.Example.com:443/?q=1#top', 'https://sms.example.com/api/v1'],
  ])('normalizes baseUrl %j to %j', async (baseUrl, expected) => {
    fetchMock.mockImplementation(async () => respond(200, { data: [] }))

    await client({ baseUrl }).getDevices()

    expect(lastCall().url).toBe(`${expected}/gateway/devices`)
  })

  it.each([
    'not a url',
    'ftp://sms.example.com',
    'https://',
    'https://sms.example.com:99999',
    'https://user:pass@sms.example.com',
    'https://api.textbee.dev@evil.example',
  ])(
    'rejects baseUrl %j instead of falling back to the public api',
    (baseUrl) => {
      expect(() => client({ baseUrl })).toThrow(TypeError)
      expect(() => client({ baseUrl })).not.toThrow(/api\.textbee\.dev/)
    },
  )

  it('keeps credentials in an invalid baseUrl out of the error', () => {
    expect(() => client({ baseUrl: 'https://user:secret@sms.example.com:99999' })).toThrow(
      /^(?!.*secret)/s,
    )
  })

  it('rejects a missing apiKey', () => {
    expect(() => new Textbee({ apiKey: '' })).toThrow(TypeError)
    // @ts-expect-error exercising the runtime guard for untyped callers
    expect(() => new Textbee()).toThrow(TypeError)
  })
})
