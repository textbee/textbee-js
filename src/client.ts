import { TextbeeError } from './errors'
import type {
  AccountStats,
  AddBulkJobRowsResult,
  BulkJobDetail,
  BulkJobList,
  BulkJobRow,
  Conversation,
  ConversationList,
  CreateBulkJobRequest,
  CreateBulkJobResult,
  CreateTemplateRequest,
  CreateWebhookRequest,
  Device,
  IterateConversationsOptions,
  IterateMessagesOptions,
  ListBulkJobsOptions,
  ListConversationsOptions,
  ListMessagesOptions,
  ListTemplatesOptions,
  ListWebhookDeliveriesOptions,
  Message,
  MessageList,
  MessageTemplate,
  SendBulkSmsRequest,
  SendSmsRequest,
  SendSmsResponse,
  SendSmsTemplateRequest,
  Sms,
  SmsBatchResult,
  StartBulkJobResult,
  TemplateList,
  TextbeeOptions,
  UpdateTemplateRequest,
  UpdateWebhookRequest,
  Usage,
  Webhook,
  WebhookDeliveryList,
} from './types'

const DEFAULT_BASE_URL = 'https://api.textbee.dev/api/v1'
const CLIENT_ID = `textbee-js/${__SDK_VERSION__}`

type QueryValue = string | number | undefined

interface RequestInit {
  query?: Record<string, QueryValue>
  body?: unknown
  idempotencyKey?: string
}

const CLIENT_NAME_PART = /^[A-Za-z0-9._-]{1,64}\/[A-Za-z0-9._+-]{1,32}$/

export class Textbee {
  readonly #apiKey: string
  readonly #baseUrl: string
  readonly #clientId: string

  constructor(options: TextbeeOptions) {
    if (!options?.apiKey) {
      throw new TypeError('Textbee requires an apiKey')
    }

    this.#apiKey = options.apiKey
    this.#baseUrl = normalizeBaseUrl(options.baseUrl)
    this.#clientId = clientId(options.clientName)
  }

  /**
   * Send an SMS to one or more recipients. Give `message`, or `templateId`
   * with `variables` to send a saved template.
   */
  async sendSms(
    request: SendSmsRequest | SendSmsTemplateRequest,
  ): Promise<SendSmsResponse> {
    const body: Record<string, unknown> = {
      message: request.message,
      recipients: request.recipients,
      ...simFields(request),
    }

    if ('templateId' in request) {
      body.templateId = request.templateId
      if (request.variables !== undefined) {
        body.variables = request.variables
      }
      if (request.strictVariables !== undefined) {
        body.strictVariables = request.strictVariables
      }
    }

    if (request.deviceId !== undefined) {
      body.deviceId = request.deviceId
    }
    if (request.simSubscriptionId !== undefined) {
      body.simSubscriptionId = request.simSubscriptionId
    }
    if (request.scheduledAt !== undefined) {
      body.scheduledAt =
        request.scheduledAt instanceof Date
          ? request.scheduledAt.toISOString()
          : request.scheduledAt
    }

    const payload = await this.#request<{ data: SendSmsResponse }>(
      'POST',
      '/gateway/send-sms',
      { body, idempotencyKey: request.idempotencyKey },
    )
    return payload.data
  }

  /**
   * Send several messages in one call, each with its own text and
   * recipients. For one text to many people, `sendSms` is enough. For a large
   * list you want to check, pause or cancel, use a bulk job
   * (`createBulkJob`).
   */
  async sendBulkSms(request: SendBulkSmsRequest): Promise<SendSmsResponse> {
    if ((request as { sim?: unknown }).sim != null) {
      throw new TypeError('Put sim on each entry of messages, not on the request')
    }
    const body: Record<string, unknown> = {
      messages: request.messages.map((entry) => ({
        message: entry.message,
        recipients: entry.recipients,
        ...simFields(entry),
        scheduledAt: toIsoString(entry.scheduledAt),
      })),
      deviceId: request.deviceId,
      messageTemplate: request.messageTemplate,
    }
    const payload = await this.#request<{ data: SendSmsResponse }>(
      'POST',
      '/gateway/send-bulk-sms',
      { body, idempotencyKey: request.idempotencyKey },
    )
    return payload.data
  }

  /** List the devices registered to this account. */
  async getDevices(): Promise<Device[]> {
    const payload = await this.#request<{ data: Device[] }>(
      'GET',
      '/gateway/devices',
    )
    return payload.data
  }

  /** Fetch a single device by id. */
  async getDevice(deviceId: string): Promise<Device> {
    const payload = await this.#request<{ data: Device }>(
      'GET',
      `/gateway/devices/${encodeURIComponent(deviceId)}`,
    )
    return payload.data
  }

  /** Make a device the default sender for requests that omit `deviceId`. */
  async setDefaultDevice(deviceId: string): Promise<Device> {
    const payload = await this.#request<{ data: Device }>(
      'POST',
      `/gateway/devices/${encodeURIComponent(deviceId)}/set-default`,
    )
    return payload.data
  }

  /**
   * Page through the account's sent and received messages, filtered by
   * device, batch, direction, status, text, and time range.
   */
  async getMessages(options: ListMessagesOptions = {}): Promise<MessageList> {
    // The endpoint returns { data, meta } with no outer wrapper, so the whole
    // payload is the result.
    return await this.#request<MessageList>('GET', '/gateway/messages', {
      query: {
        deviceIds: options.deviceIds?.length
          ? options.deviceIds.join(',')
          : undefined,
        smsBatchId: options.smsBatchId,
        direction: options.direction,
        status: options.status,
        search: options.search,
        contact: options.contact,
        from: toIsoString(options.from),
        to: toIsoString(options.to),
        order: options.order,
        page: options.page,
        limit: options.limit,
        cursor: options.cursor,
      },
    })
  }

  /**
   * Iterate every message matching the filters, following the pagination
   * cursor until the end. `limit` is the page size, not a cap on the total.
   * Use `order: 'asc'` with a `from` bound to drain forward when polling.
   * `from` is inclusive, so a poll that resumes from the last `createdAt` sees
   * that message again; skip ids you have already handled.
   *
   * ```ts
   * for await (const message of textbee.iterateMessages({ direction: 'received' })) {
   *   handle(message)
   * }
   * ```
   */
  async *iterateMessages(
    options: IterateMessagesOptions = {},
  ): AsyncGenerator<Message, void, undefined> {
    let page = await this.getMessages(options)
    yield* page.data

    while (page.meta.nextCursor) {
      page = await this.getMessages({ ...options, cursor: page.meta.nextCursor })
      yield* page.data
    }
  }

  /** Fetch a single message, including its delivery status. */
  async getSms(deviceId: string, smsId: string): Promise<Sms> {
    const payload = await this.#request<{ data: Sms }>(
      'GET',
      `/gateway/devices/${encodeURIComponent(deviceId)}/sms/${encodeURIComponent(smsId)}`,
    )
    return payload.data
  }

  /**
   * Fetch a batch and every message in it, by the `smsBatchId` a send returns.
   * Needs the id of the device that sent the batch. When textbee picked the
   * device, use `getMessages({ smsBatchId })` instead.
   */
  async getSmsBatch(
    deviceId: string,
    smsBatchId: string,
  ): Promise<SmsBatchResult> {
    const payload = await this.#request<{ data: SmsBatchResult }>(
      'GET',
      `/gateway/devices/${encodeURIComponent(deviceId)}/sms-batch/${encodeURIComponent(smsBatchId)}`,
    )
    return payload.data
  }

  /**
   * List one page of the account's message templates, last used first.
   * `meta.totalPages` says how many pages there are.
   */
  async listTemplates(options: ListTemplatesOptions = {}): Promise<TemplateList> {
    // The endpoint returns { data, meta } with no outer wrapper.
    return await this.#request<TemplateList>('GET', '/gateway/templates', {
      query: {
        page: options.page,
        limit: options.limit,
        search: options.search,
      },
    })
  }

  /** Save a new message template. */
  async createTemplate(request: CreateTemplateRequest): Promise<MessageTemplate> {
    const payload = await this.#request<{ data: MessageTemplate }>(
      'POST',
      '/gateway/templates',
      { body: { name: request.name, body: request.body } },
    )
    return payload.data
  }

  /** Change the name or text of a template. Omitted fields keep their value. */
  async updateTemplate(
    templateId: string,
    request: UpdateTemplateRequest,
  ): Promise<MessageTemplate> {
    const payload = await this.#request<{ data: MessageTemplate }>(
      'PATCH',
      `/gateway/templates/${encodeURIComponent(templateId)}`,
      { body: { name: request.name, body: request.body } },
    )
    return payload.data
  }

  /** Delete a template. */
  async deleteTemplate(templateId: string): Promise<void> {
    await this.#request<void>(
      'DELETE',
      `/gateway/templates/${encodeURIComponent(templateId)}`,
    )
  }

  /**
   * List one page of conversations, one per contact, the newest first. Pass
   * `nextCursor` as `cursor` for the next page.
   */
  async listConversations(
    options: ListConversationsOptions = {},
  ): Promise<ConversationList> {
    // The endpoint returns { data, nextCursor, hasMore } with no outer wrapper.
    return await this.#request<ConversationList>('GET', '/gateway/conversations', {
      query: {
        search: options.search,
        deviceIds: options.deviceIds?.length ? options.deviceIds.join(',') : undefined,
        limit: options.limit,
        cursor: options.cursor,
      },
    })
  }

  /** Iterate every conversation, following `nextCursor` until the end. */
  async *iterateConversations(
    options: IterateConversationsOptions = {},
  ): AsyncGenerator<Conversation, void, undefined> {
    let page = await this.listConversations(options)
    yield* page.data
    while (page.hasMore && page.nextCursor) {
      page = await this.listConversations({ ...options, cursor: page.nextCursor })
      yield* page.data
    }
  }

  /**
   * Count the conversations with a message that came in after they were last
   * marked read. Counted up to 100: 100 means 100 or more.
   */
  async getUnreadConversationCount(): Promise<number> {
    const payload = await this.#request<{ data: { count: number } }>(
      'GET',
      '/gateway/conversations/unread-count',
    )
    return payload.data.count
  }

  /**
   * Mark the conversation with `contact` (from `listConversations`) read up to
   * `readAt`, the `createdAt` of the newest message you showed. Omit
   * `readAt` for now. A message that comes in later makes it unread again.
   */
  async markConversationRead(contact: string, readAt?: string | Date): Promise<void> {
    await this.#request<void>('POST', '/gateway/conversations/read', {
      body: { contact, readAt: toIsoString(readAt) },
    })
  }

  /**
   * Create a draft bulk job: one text, or a saved template, for a list of
   * recipients. Nothing is sent until `startBulkJob`. A draft not started in
   * 24 hours is deleted.
   */
  async createBulkJob(request: CreateBulkJobRequest): Promise<CreateBulkJobResult> {
    // The endpoint returns { id, status } with no outer wrapper.
    return await this.#request<CreateBulkJobResult>('POST', '/gateway/bulk-jobs', {
      body: {
        messageTemplate: request.messageTemplate,
        templateId: request.templateId,
        deviceId: request.deviceId,
        ...simFields(request),
        scheduledAt: toIsoString(request.scheduledAt),
        strictVariables: request.strictVariables,
      },
    })
  }

  /**
   * Add 1 to 5,000 recipients to a draft job. Call it again for a longer
   * list. A job holds at most the bulk limit of your plan, and never more
   * than 100,000 rows; a call past it gets a 400. A number the job already
   * has is counted in `duplicates`, and a bad row comes back in `invalid`.
   */
  async addBulkJobRows(jobId: string, rows: BulkJobRow[]): Promise<AddBulkJobRowsResult> {
    return await this.#request<AddBulkJobRowsResult>(
      'POST',
      `/gateway/bulk-jobs/${encodeURIComponent(jobId)}/rows`,
      { body: { rows } },
    )
  }

  /**
   * Start a draft job. textbee checks the plan limits against the valid rows,
   * then sends in paced waves, or at `scheduledAt`. Every valid row counts as
   * one message.
   */
  async startBulkJob(jobId: string): Promise<StartBulkJobResult> {
    return await this.#request<StartBulkJobResult>(
      'POST',
      `/gateway/bulk-jobs/${encodeURIComponent(jobId)}/start`,
    )
  }

  /** List one page of started bulk jobs, newest first. Drafts are not listed. */
  async listBulkJobs(options: ListBulkJobsOptions = {}): Promise<BulkJobList> {
    // The endpoint returns { data, meta } with no outer wrapper.
    return await this.#request<BulkJobList>('GET', '/gateway/bulk-jobs', {
      query: { page: options.page, limit: options.limit, status: options.status },
    })
  }

  /** Fetch a bulk job with live counts and its text. */
  async getBulkJob(jobId: string): Promise<BulkJobDetail> {
    return await this.#bulkJob('GET', jobId, '')
  }

  /**
   * Stop new waves of a running job. Messages already handed to the phone
   * still send.
   */
  async pauseBulkJob(jobId: string): Promise<BulkJobDetail> {
    return await this.#bulkJob('POST', jobId, '/pause')
  }

  /** Send the waves of a paused job again. */
  async resumeBulkJob(jobId: string): Promise<BulkJobDetail> {
    return await this.#bulkJob('POST', jobId, '/resume')
  }

  /**
   * Cancel every message of a job not yet handed to the phone. Cancelled
   * messages are not sent or counted. A draft can be cancelled too.
   */
  async cancelBulkJob(jobId: string): Promise<BulkJobDetail> {
    return await this.#bulkJob('POST', jobId, '/cancel')
  }

  /** Totals across the whole account: messages sent and received, devices, API keys. */
  async getStats(): Promise<AccountStats> {
    const payload = await this.#request<{ data: AccountStats }>('GET', '/gateway/stats')
    return payload.data
  }

  /** The plan, its limits, and the messages, devices, webhooks and templates used. */
  async getUsage(): Promise<Usage> {
    // The endpoint returns the usage with no outer wrapper.
    return await this.#request<Usage>('GET', '/billing/usage')
  }

  /** List the webhooks on this account. */
  async listWebhooks(): Promise<Webhook[]> {
    const payload = await this.#request<{ data: Webhook[] }>('GET', '/webhooks')
    return payload.data
  }

  /** Fetch one webhook. */
  async getWebhook(webhookId: string): Promise<Webhook> {
    const payload = await this.#request<{ data: Webhook }>(
      'GET',
      `/webhooks/${encodeURIComponent(webhookId)}`,
    )
    return payload.data
  }

  /**
   * Add a webhook. textbee POSTs the chosen events to `deliveryUrl`, signed
   * with `signingSecret`. Your plan sets how many webhooks you can have.
   */
  async createWebhook(request: CreateWebhookRequest): Promise<Webhook> {
    const payload = await this.#request<{ data: Webhook }>('POST', '/webhooks', {
      body: {
        deliveryUrl: request.deliveryUrl,
        signingSecret: request.signingSecret,
        events: request.events,
        name: request.name,
        deviceIds: request.deviceIds,
      },
    })
    return payload.data
  }

  /** Change a webhook. Omitted fields keep their value. */
  async updateWebhook(webhookId: string, request: UpdateWebhookRequest): Promise<Webhook> {
    const payload = await this.#request<{ data: Webhook }>(
      'PATCH',
      `/webhooks/${encodeURIComponent(webhookId)}`,
      {
        body: {
          deliveryUrl: request.deliveryUrl,
          signingSecret: request.signingSecret,
          events: request.events,
          name: request.name,
          deviceIds: request.deviceIds,
          isActive: request.isActive,
        },
      },
    )
    return payload.data
  }

  /** Delete a webhook. Its delivery history stays readable. */
  async deleteWebhook(webhookId: string): Promise<void> {
    await this.#request<unknown>('DELETE', `/webhooks/${encodeURIComponent(webhookId)}`)
  }

  /**
   * List one page of webhook deliveries, newest first: what textbee sent,
   * what your endpoint answered, and whether a retry is pending.
   */
  async listWebhookDeliveries(
    options: ListWebhookDeliveriesOptions = {},
  ): Promise<WebhookDeliveryList> {
    const payload = await this.#request<{ data: WebhookDeliveryList }>(
      'GET',
      '/webhooks/notifications',
      {
        query: {
          page: options.page,
          limit: options.limit,
          status: options.status,
          eventType: options.eventType,
          deviceId: options.deviceId,
          webhookSubscriptionId: options.webhookId,
          start: toIsoString(options.start),
          end: toIsoString(options.end),
        },
      },
    )
    return payload.data
  }

  async #bulkJob(method: string, jobId: string, action: string): Promise<BulkJobDetail> {
    const payload = await this.#request<{ data: BulkJobDetail }>(
      method,
      `/gateway/bulk-jobs/${encodeURIComponent(jobId)}${action}`,
    )
    return payload.data
  }

  async #request<T>(
    method: string,
    path: string,
    init: RequestInit = {},
  ): Promise<T> {
    const url = new URL(`${this.#baseUrl}${path}`)
    for (const [key, value] of Object.entries(init.query ?? {})) {
      if (value !== undefined) {
        url.searchParams.set(key, String(value))
      }
    }

    const headers: Record<string, string> = {
      'x-api-key': this.#apiKey,
      'user-agent': this.#clientId,
      'x-sdk-client': this.#clientId,
      accept: 'application/json',
    }
    if (init.body !== undefined) {
      headers['content-type'] = 'application/json'
    }
    if (init.idempotencyKey !== undefined) {
      headers['idempotency-key'] = init.idempotencyKey
    }

    const response = await fetch(url, {
      method,
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    })

    const payload = await readBody(response)

    if (!response.ok) {
      throw new TextbeeError(response.status, errorMessage(payload, response.status), payload)
    }

    return payload as T
  }
}

/**
 * Resolve the API root from a base URL. A bare origin gets /api/v1, a path
 * containing /api/v1 is cut there, and any other path is kept as given for
 * proxies that map a prefix onto the API. Bad values throw rather than falling
 * back, so a typo never sends a self-hoster's key to the public API.
 */
function normalizeBaseUrl(raw: string | undefined): string {
  const value = raw?.trim()
  if (!value) {
    return DEFAULT_BASE_URL
  }

  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(value)
    ? value
    : `https://${value}`

  let url: URL
  try {
    url = new URL(withScheme)
  } catch {
    throw new TypeError(
      'baseUrl is not a valid URL. Use your textbee api, ' +
        'for example https://sms.example.com. The /api/v1 suffix is added for you.',
    )
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new TypeError(`baseUrl must be http or https, got "${url.protocol}"`)
  }
  // textbee never uses basic auth, and https://api.textbee.dev@evil.com reads
  // like textbee while sending the key to evil.com.
  if (url.username || url.password) {
    throw new TypeError('baseUrl must not contain a username or password')
  }

  const segments = url.pathname.split('/').filter(Boolean)
  let cut = -1
  for (let i = segments.length - 2; i >= 0; i--) {
    if (
      segments[i]!.toLowerCase() === 'api' &&
      segments[i + 1]!.toLowerCase() === 'v1'
    ) {
      cut = i + 2
      break
    }
  }

  let path: string[]
  if (cut === -1) {
    path = [...segments, 'api', 'v1']
  } else {
    // Anything after /api/v1 is a route, not part of the root, so it is dropped.
    path = [...segments.slice(0, cut - 2), 'api', 'v1']
  }

  return [url.origin, ...path].join('/')
}

function toIsoString(value: string | Date | undefined): string | undefined {
  return value instanceof Date ? value.toISOString() : value
}

/** The SIM fields of a send body. Invalid values go out as given, so the server refuses them. */
function simFields({ sim, simSlotIndex }: { sim?: number; simSlotIndex?: number }): {
  sim?: number | string
  simSlotIndex?: number
} {
  return {
    // JSON writes NaN and Infinity as null, which means no SIM chosen
    sim: typeof sim === 'number' && !Number.isFinite(sim) ? String(sim) : sim,
    // A server from before sim ignores it and would use the default SIM, so send the slot too
    simSlotIndex: simSlotIndex ?? slotOfSim(sim),
  }
}

// -1 is refused by every server, so a sim that is not valid never sends from the default SIM
function slotOfSim(sim: unknown): number | undefined {
  if (sim === undefined || sim === null) return undefined
  const text = typeof sim === 'number' ? String(sim) : typeof sim === 'string' ? sim.trim() : 'x'
  if (text === '') return undefined
  return /^[0-9]{1,9}$/.test(text) ? Number(text) - 1 : -1
}

async function readBody(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) {
    return undefined
  }

  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function errorMessage(payload: unknown, status: number): string {
  if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>
    // Framework errors ({ statusCode, message, error }) carry the detail in
    // message, and error is only the reason phrase such as "Not Found".
    const keys = 'statusCode' in record ? ['message', 'error'] : ['error', 'message']
    for (const key of keys) {
      const value = record[key]
      if (typeof value === 'string' && value) {
        return value
      }
      if (
        Array.isArray(value) &&
        value.length > 0 &&
        value.every((item) => typeof item === 'string')
      ) {
        return value.join('; ')
      }
    }
  }

  return `HTTP ${status}`
}

function clientId(clientName: string | undefined): string {
  if (clientName === undefined) return CLIENT_ID
  const parts = typeof clientName === 'string' ? clientName.trim().split(/\s+/) : []
  if (parts.length === 0 || parts.length > 4 || !parts.every((part) => CLIENT_NAME_PART.test(part))) {
    throw new TypeError('clientName must look like name/version, for example my-app/1.2.0')
  }
  return `${parts.join(' ')} ${CLIENT_ID}`
}
