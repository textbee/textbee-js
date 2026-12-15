# @textbee/sdk

[![npm](https://img.shields.io/npm/v/@textbee/sdk)](https://www.npmjs.com/package/@textbee/sdk)
[![CI](https://github.com/textbee/textbee-js/actions/workflows/ci.yaml/badge.svg)](https://github.com/textbee/textbee-js/actions/workflows/ci.yaml)
[![license](https://img.shields.io/npm/l/@textbee/sdk)](./LICENSE)

Official JavaScript SDK for [textbee.dev](https://textbee.dev), the open source SMS gateway that turns an Android phone into an SMS API.

Zero dependencies, TypeScript types included, works in Node 18+, Bun, Deno, Cloudflare Workers, and Vercel Edge.

Writing Python? Use the official [Python SDK](https://github.com/textbee/textbee-python): `pip install textbee`.

## Install

```bash
npm install @textbee/sdk
```

```bash
pnpm add @textbee/sdk
```

## Quickstart

Get an API key from the [textbee dashboard](https://textbee.dev/dashboard), then:

```js
import { Textbee } from '@textbee/sdk'

const textbee = new Textbee({ apiKey: process.env.TEXTBEE_API_KEY })

await textbee.sendSms({
  recipients: ['+12025550123'],
  message: 'Hello from textbee!',
})
```

## Send options

`sendSms` needs `recipients`, and either `message` or a `templateId` (see [Message templates](#message-templates)). Everything else is optional.

| Option | Type | What it does |
| --- | --- | --- |
| `deviceId` | `string` | Which phone sends the message. Omit it and textbee uses your default device, or the enabled device with the most recent heartbeat. |
| `simSlotIndex` | `number` | Which SIM sends the message, by its slot in the phone. `0` is SIM 1, `1` is SIM 2. Omit it and the phone uses its default SIM. |
| `simSubscriptionId` | `number` | Deprecated. Use `simSlotIndex`. See [Choosing a SIM](#choosing-a-sim). |
| `scheduledAt` | `string \| Date` | Send later instead of now. ISO 8601 or a `Date`, must be in the future. |

```js
await textbee.sendSms({
  recipients: ['+12025550123'],
  message: 'Your appointment is tomorrow at 9am',
  deviceId: '65f0000000000000000000aa',
  simSlotIndex: 1,
  scheduledAt: new Date(Date.now() + 60 * 60 * 1000),
})
```

### Choosing a SIM

Use `simSlotIndex: 0` for SIM 1 and `simSlotIndex: 1` for SIM 2. The slot is the place of the SIM in the phone. It stays the same when you take the SIM out and put it back.

The slot is the place in the phone, not a specific card. A different card in that slot sends from the new card.

It works with or without `deviceId`. If the slot has no active SIM, the message fails with the error code `SIM_SLOT_EMPTY`. textbee never sends it from another SIM. With textbee app versions before slot support, the server refuses a slot it cannot map from the phone's last SIM report with HTTP 400, so the call throws.

`simSubscriptionId` still works, but it is deprecated. It is an Android id that changes when a SIM is reinserted. A stale id sends from the default SIM and nothing errors. If you send both options, textbee uses `simSlotIndex` and ignores the id.

## Message templates

Save a text once and send it with different values. `{{ name }}` in a template is a variable. `{{ name | there }}` uses `there` when the value is empty. Quotes around the default are optional, and they keep spaces at its ends: `{{ name | " friend" }}`.

```js
const template = await textbee.createTemplate({
  name: 'Order ready',
  body: 'Hi {{ name | there }}, order {{ order_id }} is ready',
})

await textbee.sendSms({
  recipients: ['+12025550123'],
  templateId: template.id,
  variables: { name: 'Ana', order_id: 'A-1042' },
})
```

Send `templateId` in place of `message`. Sending both fails with 400.

| Option | Type | What it does |
| --- | --- | --- |
| `templateId` | `string` | Id of a saved template. The message is the template text with its variables filled in. |
| `variables` | `object` | Values by variable name: text, numbers, `true`, `false` or `null`. At most 100 values. A missing, empty or `null` value gets the default, or empty text when there is no default. |
| `strictVariables` | `boolean` | When `true`, a variable with no value and no default fails the send with 400, and nothing is sent. Defaults to `false`. |

Manage templates:

```js
// One page, last used first. limit is 1 to 100 and defaults to 100.
const { data, meta } = await textbee.listTemplates({ search: 'order', page: 1, limit: 20 })
console.log(meta.total, meta.totalPages)

// variables lists the names a template uses, without defaults
data.forEach((t) => console.log(t.id, t.name, t.variables))

await textbee.updateTemplate(template.id, { body: 'Hi {{ name }}, your order is ready' })
await textbee.deleteTemplate(template.id)
```

Each template name is used once per account. Your plan sets how many templates you can keep. A create over the limit throws a `TextbeeError` with status 400, and `error.body.hasReachedLimit` is `true`.

## Devices

```js
const devices = await textbee.getDevices()
const device = await textbee.getDevice(deviceId)

// Change which device handles sends that omit deviceId
await textbee.setDefaultDevice(deviceId)
```

## Messages and delivery status

History is account-level: one call covers every device, and `deviceIds` narrows it.

```js
// Paginated history across the whole account, filterable and searchable
const { data, meta } = await textbee.getMessages({
  direction: 'sent', // 'all' | 'sent' | 'received'
  deviceIds: [deviceId], // omit for every device
  status: 'delivered', // delivery state; status=failed lists failed sends
  search: 'invoice',
  from: '2026-08-01', // dates are UTC; datetimes need an explicit timezone
  to: '2026-09-01T00:00:00Z', // exclusive, so windows never double-count
  page: 1,
  limit: 50,
})

// direction on each message is lowercase and feeds straight back into filters
data.filter((m) => m.direction === 'sent')

// Which recipients of a bulk send failed: filter by the batch a send returned
const { smsBatchId } = await textbee.sendSms({ recipients, message })
const failed = await textbee.getMessages({ smsBatchId, status: 'failed' })

// Drain everything matching a filter: iterateMessages follows the
// pagination cursor for you until there is nothing left
for await (const message of textbee.iterateMessages({ direction: 'received', order: 'asc' })) {
  console.log(message.sender, message.message)
}

// A single message and its current status
const sms = await textbee.getSms(deviceId, smsId)

// A whole batch, using the smsBatchId returned by sendSms. This needs the id
// of the device that sent it; when textbee picked the device, use
// getMessages({ smsBatchId }) instead.
const { batch, messages } = await textbee.getSmsBatch(deviceId, smsBatchId)
```

`getSms` and `getSmsBatch` return the `Sms` type. It differs from the `Message` that `getMessages` returns: `device` is the device id string, not an object with the phone's name and model, and `direction` is absent (read `type`).

`batch.status` and the batch counts come from the messages in the batch, so they change as each message reports. `successCount` counts messages sent or delivered, and `failureCount` counts failed ones. `pendingCount`, `dispatchedCount`, `sentCount`, `deliveredCount` and `unknownCount` break the rest down by state.

## Verifying webhooks

textbee signs each webhook delivery with your signing secret and sends a timestamped signature in the `X-Textbee-Signature` header:

```
X-Textbee-Signature: t=1762300000,v1=5f2b...
```

`v1` is the hex HMAC-SHA256 of `<t>.<raw body>`. `verifyWebhookRequest` reads the signature header, checks `v1` against the raw body in constant time, and rejects the request when `t` is more than 300 seconds from now. The signed timestamp makes a captured delivery useless after that window.

Verify the raw body exactly as received. A parsed and re-serialized body can differ by one byte and fail.

```js
import express from 'express'
import { verifyWebhookRequest } from '@textbee/sdk'

const app = express()

app.post('/webhooks/textbee', express.raw({ type: 'application/json' }), async (req, res) => {
  const valid = await verifyWebhookRequest({
    payload: req.body, // a Buffer, from express.raw
    headers: req.headers,
    signingSecret: process.env.TEXTBEE_WEBHOOK_SECRET,
  })

  if (!valid) return res.sendStatus(401)

  const event = JSON.parse(req.body.toString('utf8'))
  // Retries carry the same idempotencyKey. Skip keys you have already handled.
  res.sendStatus(200)
})
```

`payload` takes a string or bytes (`Buffer`, `Uint8Array`). `headers` takes Node's `req.headers`, a plain object, or a Fetch `Headers` object, and header names match in any case.

Options:

- `toleranceSeconds`: the largest allowed distance between `t` and now, in either direction. Defaults to `300`. Keep your server clock in sync (NTP).
- `allowLegacy`: an explicit opt-in for old receivers. Off by default. When it is `true` and the signature header is absent, the request is checked against `X-Signature` instead, which has no replay protection.

To check the signature header value yourself, call `verifyTimestampedWebhookSignature({ payload, signatureHeader, signingSecret })`. It takes the same `toleranceSeconds` option.

Retries and duplicates: a failed delivery is retried with a fresh `t`, so each attempt passes the freshness check. Every payload carries an `idempotencyKey`. Store the keys you have processed and skip repeats.

**Deprecated:** `verifyWebhookSignature` checks only `X-Signature`. It still works because textbee still sends that header, but it has no replay protection. See [textbee.dev/docs/webhooks](https://textbee.dev/docs/webhooks) for the upgrade steps.

## SMS utilities

Pure helpers for working with SMS text and phone numbers. No API key, no network calls, and they are useful with any SMS provider, not just textbee. Import only what you need and the rest is tree-shaken away.

### Segments and encoding

Carriers bill per segment, not per message. A message stays in the 7-bit GSM alphabet at 160 characters per segment, but a single character outside that alphabet, one emoji or one curly quote, switches the whole message to UCS-2 and drops the limit to 70.

```js
import { countSmsSegments, getSmsEncoding, findNonGsm7Characters } from '@textbee/sdk'

countSmsSegments('Your code is 123456')
// { encoding: 'gsm-7', length: 19, segments: 1, remainingInSegment: 141 }

countSmsSegments('Your code is 123456 🎉')
// { encoding: 'ucs-2', length: 22, segments: 1, remainingInSegment: 48 }

getSmsEncoding('plain ascii') // 'gsm-7'
findNonGsm7Characters('Hi 🎉') // ['🎉']
```

Longer messages are split, and concatenation headers shrink each segment to 153 characters (GSM-7) or 67 (UCS-2). `remainingInSegment` counts single-unit characters, so a two-unit character such as an emoji or `€` may not fit even when it reads as 1.

### Keeping messages in GSM-7

Text pasted from a word processor or a CMS is full of curly quotes, ellipses, and non-breaking spaces. `sanitizeForGsm7` swaps them for plain equivalents so a message does not silently cost three times as much.

```js
import { sanitizeForGsm7, countSmsSegments } from '@textbee/sdk'

const pasted = '“Your order shipped…”'
countSmsSegments(pasted).encoding // 'ucs-2'

const clean = sanitizeForGsm7(pasted) // '"Your order shipped..."'
countSmsSegments(clean).encoding // 'gsm-7'

// Optionally strip accents that GSM-7 does not carry. Letters it does carry,
// like é, ü, and ñ, are always left alone.
sanitizeForGsm7('naïve', { transliterateAccents: true }) // 'naive'
```

It is best effort: characters with no safe equivalent pass through untouched. Check the result with `getSmsEncoding` and see what is left with `findNonGsm7Characters`.

### Phone number helpers

textbee does not require international format. Local numbers are sent as written and reach recipients in the same country as the sending SIM. Short codes are sent as written too. They work only in the sending SIM's country, and some work only on one carrier. International format works for every recipient, so use these helpers when you send to more than one country or match replies to stored numbers.

```js
import { isValidE164, normalizePhoneNumber } from '@textbee/sdk'

isValidE164('+12025550123') // true
isValidE164('202-555-0123') // false

normalizePhoneNumber('+1 (202) 555-0123') // '+12025550123'
normalizePhoneNumber('0012025550123') // '+12025550123'
normalizePhoneNumber('(202) 555-0123', { defaultCountryCode: '1' }) // '+12025550123'
normalizePhoneNumber('not a number') // null
```

These are format-only helpers, not [libphonenumber](https://github.com/google/libphonenumber). They know nothing about country dialing plans, so a well-formed but unassigned number still passes. Input that cannot be normalized returns `null`; an unusable `defaultCountryCode` throws a `TypeError`.

## Errors

Any non-2xx response throws a `TextbeeError` carrying the status and the parsed body. Network failures reject with the underlying `fetch` error instead.

```js
import { TextbeeError } from '@textbee/sdk'

try {
  await textbee.sendSms({ recipients: ['+12025550123'], message: 'hi' })
} catch (error) {
  if (error instanceof TextbeeError) {
    console.error(error.status, error.message)
  } else {
    throw error
  }
}
```

## Client options

```js
new Textbee({
  apiKey: 'your-api-key',
  baseUrl: 'https://api.textbee.dev/api/v1', // the default
  clientName: 'my-app/1.2.0', // optional
})
```

Set `clientName` when you publish a tool or integration built on this SDK. It names your tool in the request headers, ahead of the SDK's own name. Use `name/version`.

### Self-hosted textbee

Point `baseUrl` at your own instance. The `/api/v1` suffix is optional, so all of these reach the same API:

```js
new Textbee({ apiKey, baseUrl: 'https://sms.example.com' })
new Textbee({ apiKey, baseUrl: 'https://sms.example.com/api/v1' })
new Textbee({ apiKey, baseUrl: 'http://localhost:3001' })
```

If the API sits under a path prefix, give the prefix: `https://example.com/textbee` reaches `https://example.com/textbee/api/v1`. The SDK adds `/api/v1` unless the path already contains it, the same rule the textbee MCP server uses for `TEXTBEE_BASE_URL`. A value with no scheme gets `https://`. An invalid URL, or one with a username or password, throws a `TypeError` instead of falling back to the hosted API, so a typo never sends your key to textbee.dev.

## What is not covered yet

The SDK focuses on sending and reading messages. Bulk send and a few device operations are still REST only, documented at [textbee.dev/docs](https://textbee.dev/docs).

## Community and support

Questions or feedback? Join the community on [Discord](https://textbee.dev/discord) or email support@textbee.dev.

## License

MIT. Part of the [textbee](https://github.com/textbee/textbee) project.
