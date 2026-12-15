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
   * Which SIM sends the message, by its slot in the phone. `0` is SIM 1 and
   * `1` is SIM 2. Works with or without `deviceId`.
   *
   * If the slot has no active SIM, the message fails with the error code
   * `SIM_SLOT_EMPTY`. It is never sent from another SIM. Omit it and the phone
   * uses its default SIM.
   *
   * The slot is the place in the phone, not a specific card: a different card
   * in that slot sends from the new card. With textbee app versions before slot
   * support, the server refuses a slot it cannot map from the phone's last SIM
   * report with HTTP 400, so the call throws.
   */
  simSlotIndex?: number

  /**
   * Which SIM sends the message, by its Android subscription id.
   *
   * @deprecated Use `simSlotIndex`. Android changes this id when a SIM is
   * reinserted, and a stale id sends from the default SIM with no error. It
   * still works. If you send both, textbee uses `simSlotIndex` and ignores
   * this value.
   */
  simSubscriptionId?: number

  /**
   * Send later instead of now, as an ISO 8601 string or a `Date`.
   *
   * Must be in the future. Omit for an immediate send.
   */
  scheduledAt?: string | Date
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
  /** The SIM slot the sender asked for. `0` is SIM 1, `1` is SIM 2. */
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

