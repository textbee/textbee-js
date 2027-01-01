export interface TextbeeOptions {
  /** API key from the textbee dashboard. Sent as the `x-api-key` header. */
  apiKey: string

  /**
   * Your self-hosted textbee API. Defaults to `https://api.textbee.dev/api/v1`.
   *
   * `/api/v1` is added unless the path already contains it, so
   * `https://sms.example.com` and `https://example.com/textbee` both work. A URL
   * that contains `/api/v1` is cut there, so a pasted endpoint URL still works.
   * A value with no scheme gets `https://`. An invalid URL throws a `TypeError`
   * rather than falling back, so a typo never sends your key to the public API.
   */
  baseUrl?: string

  /**
   * Name and version of an app or tool built on this SDK, for example
   * `my-app/1.2.0`. It is sent ahead of the SDK's own name in the client
   * headers. Each space-separated part must look like `name/version`, or the
   * constructor throws a `TypeError`.
   */
  clientName?: string
}

export interface SendSmsRequest {
  /** The message body. */
  message: string

  /**
   * Phone numbers or short codes. International format (`+12025550123`)
   * reaches any country. Local numbers reach recipients in the sending SIM's
   * country. Short codes work only in that country, and some only on one
   * carrier. Values with letters are rejected with 400.
   */
  recipients: string[]

  /**
   * Which phone sends the message. Get ids from `getDevices()`.
   *
   * Omit it and textbee picks the sender for you: your default device first,
   * otherwise the enabled device with the most recent heartbeat. A malformed id
   * fails with 400 rather than falling back, so a typo cannot send from the
   * wrong phone.
   */
  deviceId?: string

  /**
   * Which SIM sends the message: `1` is SIM 1 and `2` is SIM 2, up to `8`.
   * Works with or without `deviceId`. Any other number, `0` included, fails
   * with 400.
   *
   * If that place has no active SIM, the message fails with the error code
   * `SIM_SLOT_EMPTY`. It is not sent from another SIM (textbee app 2.10.0 or later). Omit it and the phone
   * uses the preferred SIM set in the textbee app, or its default SIM.
   *
   * The number is the place in the phone, not a specific card: a different
   * card in that place sends from the new card. With older textbee app
   * versions, the server refuses a SIM it cannot find in the phone's last SIM
   * report with HTTP 400, so the call throws.
   */
  sim?: number

  /**
   * The older way to choose the SIM, still supported. It counts from 0: `0` is
   * SIM 1 and `1` is SIM 2. Prefer `sim`. If you send both, they must name the
   * same SIM, or the send fails with 400.
   */
  simSlotIndex?: number

  /**
   * Which SIM sends the message, by its Android subscription id.
   *
   * @deprecated Use `sim`. Android changes this id when a SIM is reinserted,
   * and a stale id sends from the default SIM with no error. It still works.
   * If you also send `sim` or `simSlotIndex`, textbee ignores this value.
   */
  simSubscriptionId?: number

  /**
   * Send later instead of now, as an ISO 8601 string or a `Date`.
   *
   * Must be in the future. Omit for an immediate send.
   */
  scheduledAt?: string | Date

  /**
   * A unique value for this send, 1 to 255 printable ASCII characters with no
   * spaces, for example a UUID. Sent as the `Idempotency-Key` header, never in
   * the body. Send the same key when you retry the same request: for 24 hours
   * textbee answers the retry with the first answer, and nothing is sent or
   * counted again. A retry while the first request still runs gets 409, and
   * the same key with a different request gets 422.
   */
  idempotencyKey?: string
}

/**
 * A send of a saved template: `templateId` in place of `message`. The other
 * fields work as in `SendSmsRequest`.
 */
export interface SendSmsTemplateRequest extends Omit<SendSmsRequest, 'message'> {
  /** Not allowed with `templateId`: sending both fails with 400. */
  message?: never

  /**
   * Id of a saved template, from `listTemplates()`. The message is the
   * template text with its variables filled in from `variables`. The template
   * counts one use when the send is accepted.
   */
  templateId: string

  /**
   * Values for the template variables, by variable name. A variable with no
   * value, or an empty, blank or `null` value, gets its default from
   * `{{ name | default }}`. A variable with no default becomes empty text, or
   * fails the send with `strictVariables`. Numbers and booleans are sent as
   * text. More than 100 values, or a value over 9000 characters, fails with
   * 400.
   */
  variables?: TemplateVariables

  /**
   * When `true`, a variable without a default that has no value, or an empty
   * or blank value, fails the send with 400 that names the variables, and
   * nothing is sent. Defaults to `false`: such a variable becomes empty text.
   */
  strictVariables?: boolean
}

/** Values for template variables, by variable name. */
export type TemplateVariables = Record<string, string | number | boolean | null>

/** A reason the send will probably fail, such as `SMS_PERMISSION_MISSING`. */
export interface SendSmsWarning {
  code: string
  message: string
}

/** Returned when the message was accepted for delivery and queued. */
export interface SendSmsQueuedResponse {
  success: true
  message: string
  smsBatchId: string
  recipientCount: number
  /** When a large send, spread over several waves, should finish. */
  estimatedCompletionAt?: string
  /** Present when the phone last reported a problem, such as the SMS permission off. */
  warning?: SendSmsWarning
}

/** Returned when the message was dispatched to the device immediately. */
export interface SendSmsImmediateResponse {
  successCount: number
  failureCount?: number
  /** Present when the phone last reported a problem, such as the SMS permission off. */
  warning?: SendSmsWarning
  [key: string]: unknown
}

/**
 * The send response shape depends on how the message was dispatched. Narrow it
 * with `'smsBatchId' in result` before reading batch fields.
 */
export type SendSmsResponse = SendSmsQueuedResponse | SendSmsImmediateResponse

export interface ListMessagesOptions {
  /** Only messages from these devices. Omit for every device on the account. */
  deviceIds?: string[]

  /**
   * Only messages from this batch, using the `smsBatchId` a send returns.
   * Combine with `status: 'failed'` to list the recipients that failed.
   */
  smsBatchId?: string

  /** Filter by direction. Defaults to `all`. */
  direction?: 'all' | 'sent' | 'received'

  /** Filter by delivery state, e.g. `failed` to list sends that failed. */
  status?:
    | 'pending'
    | 'dispatched'
    | 'sent'
    | 'delivered'
    | 'failed'
    | 'unknown'
    | 'cancelled'
    | 'received'

  /** Free text match across the message body, recipient, and sender. */
  search?: string

  /**
   * Only messages with this person, sent and received: a phone number in any
   * common form (`5555550123`, `+15555550123`) or a sender name. Local
   * numbers are read with the country of each SIM on your devices. Messages
   * stored before textbee kept a contact number are not matched.
   */
  contact?: string

  /**
   * Inclusive lower bound on when the platform stored the message. A string
   * must carry an explicit timezone (`2026-08-01T00:00:00Z`); a bare date like
   * `2026-08-01` is read as UTC midnight.
   */
  from?: string | Date

  /** Exclusive upper bound, same formats as `from`. */
  to?: string | Date

  /** `desc` (default) for newest first, `asc` to walk forward when polling. */
  order?: 'desc' | 'asc'

  /** 1-based page number. Defaults to 1. Mutually exclusive with `cursor`. */
  page?: number

  /** Items per page. Defaults to 50, capped at 100 by the API. */
  limit?: number

  /**
   * Opaque position from a previous response's `meta.nextCursor`. When set,
   * `meta` switches to cursor mode and omits the total count.
   */
  cursor?: string
}

/** Everything `iterateMessages` accepts: a filter set, minus the paging knobs it drives itself. */
export type IterateMessagesOptions = Omit<ListMessagesOptions, 'page' | 'cursor'>

export interface Device {
  _id: string
  name?: string
  brand?: string
  manufacturer?: string
  model?: string
  enabled: boolean
  isDefault: boolean
  lastHeartbeat?: string
  sentSMSCount: number
  receivedSMSCount: number
  os?: string
  osVersion?: string
  appVersionName?: string
  appVersionCode?: number
  createdAt?: string
  updatedAt?: string
}

export interface MessageDevice {
  _id: string
  name?: string
  brand?: string
  model?: string
  buildId?: string
  enabled?: boolean
}

/** Where a failure was reported from. */
export type MessageIssueSource = 'push' | 'device' | 'server'

/** One failure a message had. Kept after the message later succeeds. */
export interface MessageIssueEntry {
  code: string
  message?: string
  /** When the failure happened. ISO date. */
  at: string
  source: MessageIssueSource
  /** Set on entries rebuilt from old message fields. */
  backfilled?: boolean
  /** True when the entry is a delivery report that did not confirm delivery. The message was sent; this is not a send failure. */
  deliveryReport?: boolean
}

export interface Message {
  _id: string
  message: string
  /**
   * Direction, uppercase.
   *
   * @deprecated Read `direction` instead: it is lowercase and matches the
   * `direction` filter, so a response value feeds straight back into a query.
   */
  type: 'SENT' | 'RECEIVED'
  /** Direction, lowercase. Matches the `direction` filter values. */
  direction?: 'sent' | 'received'
  /** Message channel. Currently always `sms`; absent means `sms`. */
  channel?: string
  /** The sending or receiving device. */
  device?: MessageDevice
  /** Lowercase, and absent on messages stored before status tracking. */
  status?:
    | 'pending'
    | 'dispatched'
    | 'sent'
    | 'delivered'
    | 'failed'
    | 'unknown'
    | 'cancelled'
    | 'received'
  sender?: string
  recipient?: string
  requestedAt?: string
  dispatchedAt?: string
  sentAt?: string
  deliveredAt?: string
  /** When the message failed. Present only while status is `failed`. */
  failedAt?: string
  receivedAt?: string
  /** Current failure code. Present only while status is `failed` (test accounts can keep `FCM_SEND_SKIPPED`). */
  errorCode?: string
  /** Current failure text. Present only while status is `failed`, or as a timeout note on `unknown`. */
  errorMessage?: string
  /** Every failure the message had, plus delivery reports that did not confirm delivery (`deliveryReport: true`, not failures). Oldest first. At most 15: the first 5 and the newest 10. */
  issueHistory?: MessageIssueEntry[]
  /** The SIM the sender asked for. `1` is SIM 1, `2` is SIM 2. Absent when the send named no SIM or used `simSubscriptionId`. */
  sim?: number
  /** The same SIM as `sim`, counted from 0. `0` is SIM 1, `1` is SIM 2. */
  simSlotIndex?: number
  simSubscriptionId?: number
  smsBatch?: string
  createdAt?: string
  updatedAt?: string
}

/**
 * A send batch. The status and counts are calculated from the batch's
 * messages, so they change as each message reports.
 */
export interface SmsBatch {
  _id: string
  message: string
  recipientCount: number
  recipientPreview?: string
  /** Messages sent or delivered: `sentCount + deliveredCount`. */
  successCount: number
  /** Messages that failed. */
  failureCount: number
  /** Messages not yet handed to the phone. */
  pendingCount?: number
  /** Messages handed to the phone with no result yet. */
  dispatchedCount?: number
  /** Messages sent with no delivery report yet. */
  sentCount?: number
  /** Messages with a delivery report. */
  deliveredCount?: number
  /** Messages with no report from the phone within 20 minutes. */
  unknownCount?: number
  /** Messages a cancel of a bulk send stopped before they went to the phone. */
  cancelledCount?: number
  status:
    | 'pending'
    | 'processing'
    | 'completed'
    | 'partial_success'
    | 'failed'
    | 'unknown'
    | 'cancelled'
  error?: string
  /** When the batch reached its current final status. Absent while processing. */
  completedAt?: string
  /** When the status and counts were last calculated. */
  statusCheckedAt?: string
  createdAt?: string
  updatedAt?: string
}

/**
 * Meta for the account-level message list. Page mode carries the counters and
 * the cursor fields; cursor mode carries `limit`, `nextCursor`, and `hasMore`
 * only, skipping the expensive total count.
 */
export interface MessageListMeta {
  limit: number
  page?: number
  total?: number
  totalPages?: number
  /** Opaque position after the last message. Null on the final page. */
  nextCursor?: string | null
  hasMore?: boolean
}

/**
 * A message as `getSms` and `getSmsBatch` return it: `device` is the id
 * string, and `direction` is absent (read `type`).
 */
export interface Sms extends Omit<Message, 'device' | 'direction'> {
  /** The id of the sending or receiving device. */
  device?: string
}

export interface MessageList {
  data: Message[]
  meta: MessageListMeta
}

export interface SmsBatchResult {
  batch: SmsBatch
  messages: Sms[]
}

/** Event names textbee sends in a webhook payload. */
export type WebhookEvent =
  | 'MESSAGE_RECEIVED'
  | 'MESSAGE_SENT'
  | 'MESSAGE_DELIVERED'
  | 'MESSAGE_FAILED'
  | 'UNKNOWN_STATE'
  | 'SMS_STATUS_UPDATED'
  | 'DEVICE_OFFLINE'
  | 'DEVICE_ONLINE'

/**
 * A saved message template. `{{ name }}` in `body` is a variable, and
 * `{{ name | default }}` gives it a default for an empty value.
 */
export interface MessageTemplate {
  id: string
  /** 1 to 60 characters, used once per account. */
  name: string
  /** Template text, 1 to 1600 characters. */
  body: string
  /** Variable names in `body`, in order of first use, each once. Names only, without defaults. */
  variables: string[]
  /** When a send or bulk job last used the template. `null` when it was never used. */
  lastUsedAt: string | null
  /** How many sends and bulk jobs used the template. */
  useCount: number
  createdAt: string
  updatedAt: string
}

export interface ListTemplatesOptions {
  /** 1-based page number. Defaults to 1. A page after the last one returns an empty `data` list. */
  page?: number

  /** Templates per page, 1 to 100. Defaults to 100, and a larger value means 100. */
  limit?: number

  /**
   * Only templates whose name contains this text, case ignored. Spaces at the
   * start and end are removed. At most 60 characters.
   */
  search?: string
}

export interface TemplateListMeta {
  page: number
  limit: number
  /** Templates that match the search, or all of them without one. */
  total: number
  totalPages: number
}

export interface TemplateList {
  /** Last used first, then never used ones, each group sorted by name. */
  data: MessageTemplate[]
  meta: TemplateListMeta
}

export interface CreateTemplateRequest {
  /**
   * 1 to 60 characters after spaces at the start and end are removed. Each
   * name is used once per account, so a taken name fails with 409.
   */
  name: string

  /**
   * Template text, 1 to 1600 characters. `{{ name }}` is a variable, and
   * `{{ name | there }}` uses `there` when the value is empty. Quotes around
   * the default are optional, and keep spaces at its ends.
   */
  body: string
}

/** The fields to change. Omit a field to keep it. */
export type UpdateTemplateRequest = Partial<CreateTemplateRequest>

/** One entry of `sendBulkSms`: its own text and recipients. */
export interface BulkSmsMessage {
  /** The message text. At most 9000 bytes. */
  message: string
  /** Phone numbers or short codes, with the same rules as `sendSms`. Each one counts as one message. */
  recipients: string[]
  /** SIM for this entry, with the same rules as on `sendSms`. `1` is SIM 1, `2` is SIM 2. Omit it for the phone's default SIM. */
  sim?: number
  /** The older way to choose the SIM, still supported. It counts from 0: `0` is SIM 1, `1` is SIM 2. Prefer `sim`. */
  simSlotIndex?: number
  /** Send this entry later, as an ISO 8601 string or a `Date`. Must be in the future. */
  scheduledAt?: string | Date
}

export interface SendBulkSmsRequest {
  /** The messages to send. Each entry has its own text and recipients. */
  messages: BulkSmsMessage[]
  /**
   * Which phone sends the batch. Omit it and textbee uses your default device,
   * otherwise the enabled device with the most recent heartbeat.
   */
  deviceId?: string
  /** A label for the batch. Each entry still sends its own `message`. */
  messageTemplate?: string
  /** Sent as the `Idempotency-Key` header. Same rules as on `sendSms`. */
  idempotencyKey?: string
}

/** A conversation partner and the newest message with them. */
export interface Conversation {
  /**
   * The other party: a phone number in E.164 form, a short code, or a sender
   * name in lowercase. Pass it to `getMessages({ contact })` for the thread,
   * and to `markConversationRead`.
   */
  contact: string
  lastMessage: {
    id: string
    message?: string
    direction: 'sent' | 'received'
    status:
      | 'pending'
      | 'dispatched'
      | 'sent'
      | 'delivered'
      | 'failed'
      | 'unknown'
      | 'cancelled'
      | 'received'
    createdAt: string
    deviceId: string
  }
  /** Whether a message came in after the conversation was last marked read. */
  unread: boolean
}

export interface ListConversationsOptions {
  /**
   * Only contacts whose number or sender name contains this text. Numbers
   * match on digits, so `555-0123` finds `+15555550123`. At most 64 characters.
   */
  search?: string
  /** Only conversations with a message on one of these devices. Default: every device. */
  deviceIds?: string[]
  /** Conversations per page, 1 to 50. Defaults to 30. */
  limit?: number
  /** `nextCursor` from the previous page. */
  cursor?: string
}

export type IterateConversationsOptions = Omit<ListConversationsOptions, 'cursor'>

export interface ConversationList {
  /** Newest conversation first. */
  data: Conversation[]
  /** Pass it back as `cursor` for the next page. `null` on the last page. */
  nextCursor: string | null
  hasMore: boolean
}

/** Totals across the whole account. */
export interface AccountStats {
  totalSentSMSCount: number
  totalReceivedSMSCount: number
  totalDeviceCount: number
  totalApiKeyCount: number
}

/** Used and allowed. A `limit` of `-1` means unlimited. */
export interface UsageCount {
  used: number
  limit: number
}

/** Messages in a window. `limit` and `remaining` are `-1` when unlimited. */
export interface UsageWindow {
  used: number
  limit: number
  remaining: number
}

/** The plan, its limits and what is used. */
export interface Usage {
  plan: {
    /** Such as `free`, `pro` or `scale`. A plan made for one account shows as `custom`. */
    name: string
    interval: 'monthly' | 'yearly' | null
    /** Price per interval in the smallest currency unit, such as cents. `null` on the free plan. */
    price: { amount: number; currency: string } | null
  }
  /** Such as `active`, `trialing` or `past_due`. */
  status: string
  renewsAt: string | null
  endsAt: string | null
  /** True while the limits are lowered to the free plan because a renewal payment is unpaid. */
  paymentHold: boolean
  messages: {
    /** The current day, in UTC. */
    today: UsageWindow
    /** The current billing period. */
    period: UsageWindow & { startedAt: string; resetsAt: string }
  }
  /** Most recipients one bulk send can have. `-1` means unlimited. */
  bulkSendLimit: number
  devices: UsageCount
  webhooks: UsageCount
  /** A `limit` of `-1` means no plan limit; the account then holds up to 1,000. */
  templates: UsageCount
}

export type BulkJobStatus =
  | 'draft'
  | 'queued'
  | 'running'
  | 'paused'
  | 'completed'
  | 'cancelled'
  | 'failed'

export interface CreateBulkJobRequest {
  /**
   * Text of every message. Required unless `templateId` is given; never send
   * both. `{{ name }}` takes the row value `vars.name`, and
   * `{{ name | there }}` uses `there` when the value is empty. At most 9000
   * bytes, and each filled-in message too.
   */
  messageTemplate?: string
  /**
   * A saved template, from `listTemplates()`, in place of `messageTemplate`.
   * The job keeps the template text as it is now.
   */
  templateId?: string
  /** Which phone sends the job. Omit it and textbee picks, as on `sendSms`. */
  deviceId?: string
  /** SIM for the job, with the same rules as on `sendSms`. `1` is SIM 1, `2` is SIM 2. Omit it for the phone's default SIM. */
  sim?: number
  /** The older way to choose the SIM, still supported. It counts from 0: `0` is SIM 1, `1` is SIM 2. Prefer `sim`. */
  simSlotIndex?: number
  /** When to send, as an ISO 8601 string or a `Date`. Must be in the future at create and at start. */
  scheduledAt?: string | Date
  /**
   * When `true`, a row with no value for a variable without a default is
   * invalid: it is not stored, sent or billed. Defaults to `false`: the
   * variable becomes empty text.
   */
  strictVariables?: boolean
}

export interface CreateBulkJobResult {
  id: string
  status: 'draft'
}

/** One recipient of a bulk job. */
export interface BulkJobRow {
  /** Phone number or short code. Spaces, dashes, dots and brackets are removed. */
  phone: string
  /** Values for the template variables, by name. Numbers and booleans are stored as text. */
  vars?: Record<string, string | number | boolean>
}

export interface AddBulkJobRowsResult {
  /** Rows stored from this call. */
  accepted: number
  /** Rows left out because the job already has that number. */
  duplicates: number
  /** Rows left out, with the position in this call (from 0) and the reason. */
  invalid: { index: number; reason: string }[]
  /** Rows sent to the job so far, over all calls, valid or not. */
  totalRows: number
}

export interface StartBulkJobResult {
  id: string
  status: 'queued'
  /** Use it with `getMessages({ smsBatchId })` to follow each message. */
  smsBatchId: string
}

/** A bulk job with live counts. */
export interface BulkJob {
  id: string
  status: BulkJobStatus
  deviceId: string
  totalRows: number
  validRows: number
  duplicateRows: number
  invalidRows: number
  queuedCount: number
  sentCount: number
  deliveredCount: number
  failedCount: number
  unknownCount: number
  /** Messages a cancel stopped. They do not count against the plan. */
  cancelledCount: number
  createdAt: string
  scheduledAt: string | null
  startedAt: string | null
  pausedAt: string | null
  completedAt: string | null
  cancelledAt: string | null
  smsBatchId: string | null
  /** Why a failed job stopped. */
  error: string | null
}

/** A bulk job with its text, as `getBulkJob` and the job actions return it. */
export interface BulkJobDetail extends BulkJob {
  messageTemplate: string
  /** Variables without a default that no stored row provides. They become empty text. */
  unknownVariables: string[]
  strictVariables: boolean
}

export interface ListBulkJobsOptions {
  /** 1-based page number. Defaults to 1. A page above 10,000 gets a 400. */
  page?: number
  /** Jobs per page, 1 to 100. Defaults to 10. */
  limit?: number
  /** Only jobs with this status. Drafts are never listed. */
  status?: Exclude<BulkJobStatus, 'draft'>
}

export interface PageMeta {
  page: number
  limit: number
  total: number
  totalPages: number
}

export interface BulkJobList {
  /** Started jobs, newest first. */
  data: BulkJob[]
  meta: PageMeta
}

/** A webhook subscription. */
export interface Webhook {
  _id: string
  name?: string
  isActive: boolean
  events: WebhookEvent[]
  /** Empty or absent when events from every device are delivered. */
  deviceIds?: string[]
  deliveryUrl: string
  /** The secret that signs deliveries. */
  signingSecret?: string
  successfulDeliveryCount: number
  deliveryFailureCount: number
  deliveryAttemptCount: number
  lastDeliveryAttemptAt?: string
  lastDeliverySuccessAt?: string
  lastDeliveryFailureAt?: string
  /** Notes textbee added, such as why it paused the webhook. */
  notes?: { at: string; text: string }[]
  /** 2 means each delivery carries `X-Textbee-Timestamp` and `X-Textbee-Signature`. */
  signatureVersion: number
  createdAt: string
  updatedAt: string
  [key: string]: unknown
}

export interface CreateWebhookRequest {
  /** Public http or https URL textbee POSTs events to. Private and loopback hosts are rejected. */
  deliveryUrl: string
  /** At least 20 characters. Verify deliveries with `verifyWebhookRequest`. */
  signingSecret: string
  /** At least one event. */
  events: WebhookEvent[]
  /** Label shown in the dashboard, up to 64 characters. */
  name?: string
  /** Only events from these devices, up to 50. Empty or omitted means every device. */
  deviceIds?: string[]
}

/** The fields to change. Omit a field to keep it. */
export interface UpdateWebhookRequest extends Partial<CreateWebhookRequest> {
  /** `false` stops deliveries. `true` turns them on again, also after textbee paused the webhook. */
  isActive?: boolean
}

export type WebhookDeliveryStatus = 'pending' | 'retrying' | 'delivered' | 'failed'

/** One webhook delivery attempt record. */
export interface WebhookDelivery {
  _id: string
  webhookSubscription: string
  event: WebhookEvent
  /** The exact JSON body textbee sent. */
  payload: Record<string, unknown>
  /** `retrying` means textbee tries again; `failed` means it gave up after 10 attempts. */
  computedStatus: WebhookDeliveryStatus
  deliveryUrl?: string
  deliveryAttemptCount: number
  deliveredAt?: string
  lastDeliveryAttemptAt?: string
  nextDeliveryAttemptAt?: string
  deliveryAttemptAbortedAt?: string
  errorType?: 'retryable' | 'non-retryable'
  /** Status code your endpoint returned on the last attempt. */
  httpStatusCode?: number
  /** First 1000 characters of your endpoint's answer. */
  responseBody?: string
  idempotencyKey?: string
  createdAt: string
}

export interface ListWebhookDeliveriesOptions {
  /** 1-based page number. Defaults to 1. */
  page?: number
  /** Records per page. Defaults to 10. */
  limit?: number
  status?: WebhookDeliveryStatus
  eventType?: WebhookEvent
  /** Only deliveries for messages from this device, and its device events. */
  deviceId?: string
  /** Only one webhook. */
  webhookId?: string
  /** Start of the time range. Used only together with `end`. */
  start?: string | Date
  /** End of the time range. */
  end?: string | Date
}

export interface WebhookDeliveryList {
  /** Newest first. */
  data: WebhookDelivery[]
  meta: PageMeta
}

