# Savage store

Football's viral moments, printed on shirts and sweaters. The shop and the admin board run on Vercel:

| Part | What it is |
| --- | --- |
| `index.html` | The shop: browse designs, try them on the model, bag, checkout, order tracking. |
| `admin.html` (at `/admin`) | The admin board: orders, print queue, designs, inventory, settings. Password protected. |
| `policies.html` (at `/policies`) | Delivery, returns and privacy. The text is edited in the admin board. |
| `api/` | Vercel Functions: `catalog`, `orders`, `paystack`, `admin`. Shared code is in `api/_lib/`. |
| Postgres (Neon) | Orders, designs, stock and settings. Tables are created on the first request. |
| Vercel Blob | Uploaded design artwork. |

## Deploy on Vercel

1. **Import the repo.** In Vercel, choose **Add New → Project** and import this repository. Leave the framework preset as **Other** and the build settings empty.
2. **Add a database.** In the project, open **Storage → Create Database → Neon (Postgres)** and connect it to the project. Vercel adds `DATABASE_URL` for you.
3. **Add artwork storage.** In **Storage → Create → Blob**, create a store and connect it. Vercel adds `BLOB_READ_WRITE_TOKEN`.
4. **Add environment variables** in **Settings → Environment Variables**:

   | Name | Value | Needed? |
   | --- | --- | --- |
   | `ADMIN_PASSWORD` | A long password for `/admin` | Yes |
   | `PAYSTACK_SECRET_KEY` | From Paystack → Settings → API Keys & Webhooks. Start with `sk_test_...`, switch to `sk_live_...` to take real money | Yes, for card payments |
   | `CRON_SECRET` | Any long random string. Vercel uses it to call the daily clean-up | Recommended |
   | `RESEND_API_KEY` | From resend.com, to email you new orders | Optional |
   | `NOTIFY_EMAIL` | Where new-order emails go | Optional, with Resend |
   | `RESEND_FROM` | e.g. `Savage <orders@yourdomain.com>`, on a domain verified in Resend. Turns on customer receipts | Optional |
   | `SITE_URL` | Your final address, e.g. `https://savage.ng`, if you use a custom domain | Optional |

5. **Redeploy** (Deployments → ⋯ → Redeploy) so the new variables are used.
6. **Set the Paystack webhook.** In Paystack → Settings → API Keys & Webhooks, set the webhook URL to `https://YOUR-SITE/api/paystack`. This confirms payments even if a customer closes the page before coming back.
7. **Open `/admin`**, sign in, and go to **Settings** to add your WhatsApp number, check prices, delivery fees and the policies text. Then fill in **Inventory** if you want stock counts.

The **Overview** page lists anything still to set up.

## How it works

- **Prices are set on the server.** The shop sends only what was picked; the server looks up prices, delivery and totals, so they can't be changed in the browser.
- **Paystack.** Checkout sends the customer to Paystack's payment page. When they return, and when Paystack calls the webhook, the server asks Paystack whether the money arrived and whether the amount matches before marking the order paid.
- **WhatsApp orders** are saved as "awaiting payment" and open WhatsApp with the order filled in. Mark them paid in the admin board once the customer pays.
- **Inventory.** Stock is counted per garment, colour and size (your blanks). An empty box means "not tracked, never sells out". Each order holds its items. Unpaid orders give their items back after a set time: 2 hours for Paystack, 48 for WhatsApp, both changeable in Settings. Before cancelling a Paystack order, the server checks with Paystack in case it was paid.
- **Designs.** The five launch designs are drawn in code (`shared/catalog.js`). New designs are uploaded as PNG or SVG in the admin board and appear on the shop straight away. Designs can be hidden, reordered, marked trending or deleted.
- **Notifications.** With Resend set up, you get an email for each paid or WhatsApp order, and customers who gave an email get a receipt.

## Run it locally

Needs Node 20+ and a Postgres database.

```sh
npm install
cat > .env.local <<'ENV'
DATABASE_URL=postgres://postgres@localhost:5432/savage
ADMIN_PASSWORD=choose-one
PAYSTACK_SECRET_KEY=sk_test_xxx
ENV
npm run dev          # http://localhost:3000 and http://localhost:3000/admin
```

Without Blob, uploads up to 1.5 MB are stored in the database so you can still test.

## Tests

`npm test` runs the API end to end against a throwaway database and a fake Paystack: pricing, stock holds and sold-out, payment checks (including underpaid amounts and the webhook signature), WhatsApp orders, tracking, the admin login, design uploads and the clean-up of unpaid orders.

```sh
TEST_DATABASE_URL=postgres://postgres@localhost:5432/postgres npm test
```
