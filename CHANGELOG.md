# Changelog

## 0.10.0 (2027-01-01)

- `sim` chooses the SIM by its number: `1` is SIM 1, `2` is SIM 2. It works on `sendSms`, on each `sendBulkSms` entry and on `createBulkJob`, and it is now the recommended way. `simSlotIndex` and `simSubscriptionId` still work.
- Messages have `sim`, the SIM the sender asked for.

## 0.9.0 (2026-12-15)

- `sendBulkSms` sends several messages in one call, each with its own text and recipients.
- Bulk jobs: `createBulkJob`, `addBulkJobRows`, `startBulkJob`, `listBulkJobs`, `getBulkJob`, `pauseBulkJob`, `resumeBulkJob` and `cancelBulkJob`.
- Conversations: `listConversations`, `iterateConversations`, `getUnreadConversationCount` and `markConversationRead`. `getMessages` takes `contact` for the thread with one person.
- Webhooks: `listWebhooks`, `getWebhook`, `createWebhook`, `updateWebhook`, `deleteWebhook` and `listWebhookDeliveries`.
- `getUsage` returns the plan, its limits and what is used. `getStats` returns the account totals.
- `sendSms` and `sendBulkSms` take `idempotencyKey`, so a retry of the same send is not sent twice.
