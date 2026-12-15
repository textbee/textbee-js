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

  it('omits simSlotIndex when neither SIM option is given', async () => {
    fetchMock.mockImplementation(async () => respond(200, { data: { successCount: 1 } }))

    await client().sendSms({ message: 'none', recipients: ['+15555550123'] })

    const keys = Object.keys(lastCall().body)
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
