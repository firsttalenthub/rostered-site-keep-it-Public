# Rostered — backend + site

A working staffing/outsourcing platform: organization and talent accounts,
role requests, talent profiles, and Stripe-based subscription access —
both sides pay a one-off or annual fee to use the platform; wages and
contract terms are always agreed directly between the org and the hire.

Zero npm dependencies. Runs on plain Node.js.

## Run it locally

```bash
cd rostered-app
cp .env.example .env      # then fill in real values, see below
node server.js
```

Open **http://localhost:3000**. That's the whole site — organization
sign-up, talent sign-up, role requests, talent profiles, and `/admin.html`.

Data is stored as JSON files under `data/` (created automatically on first
run). That's fine for getting started; swap `lib/db.js` for a real database
(Postgres, etc.) later without touching the routes much.

## Setting up Stripe (required for payment to actually work)

1. Create a free Stripe account at stripe.com if you don't have one.
2. **Dashboard → Developers → API keys** — copy the **Secret key** into
   `STRIPE_SECRET_KEY` in `.env`. Use the test key while developing.
3. **Dashboard → Product catalog** — create 4 Prices:
   - Organization Annual (recurring, yearly)
   - Organization One-off (one-time)
   - Talent Annual (recurring, yearly)
   - Talent One-off (one-time)
   Copy each Price ID into the matching `STRIPE_PRICE_*` variable in `.env`.
4. **Dashboard → Developers → Webhooks** — add an endpoint pointing at
   `https://yourdomain.com/api/webhooks/stripe`, listening for
   `checkout.session.completed` and `invoice.paid`. Copy the **Signing
   secret** into `STRIPE_WEBHOOK_SECRET`.
5. While developing locally, use the [Stripe CLI](https://stripe.com/docs/stripe-cli)
   to forward webhooks to your machine:
   ```bash
   stripe listen --forward-to localhost:3000/api/webhooks/stripe
   ```

Until these are set, checkout buttons will return a clear error instead of
crashing — the rest of the site works fine without Stripe configured.

## Admin dashboard

Visit `/admin.html` and sign in with `ADMIN_PASSWORD` from your `.env`
(change it from the default before deploying). Shows every organization,
talent profile, and role request submitted.

## Deploying so you have a real, public URL

This sandbox has no outbound internet access, so it can't be reached from
a browser or actually talk to Stripe — deploy to a real host to get both.

**Render (simplest):**
1. Push this folder to a GitHub repo.
2. On render.com: New → Web Service → connect the repo.
3. Build command: (leave blank) — Start command: `node server.js`.
4. Add your `.env` values under Environment in the Render dashboard.
5. Deploy. Render gives you a live `https://yourapp.onrender.com` URL.

**Railway** and **Fly.io** work the same way — connect the repo, set env
vars, deploy.

Once live, update your Stripe webhook endpoint URL to the real domain
(step 4 in the Stripe section above) — webhooks won't reach `localhost`.

## What's still missing / next steps

- **Matching itself is manual** — the admin dashboard shows submissions,
  but you still connect orgs to talent by hand. That's normal at this
  stage; most staffing platforms start this way.
- **No email notifications** — org/talent don't get emailed when something
  happens. Consider Resend, Postgres + a queue, or a cron job later.
- **No password reset flow.**
- **JSON-file storage** won't scale past light usage — migrate to a real
  database before you have meaningful traffic.
- **No HTTPS locally** — Stripe requires HTTPS in production, which your
  host (Render/Railway/etc.) provides automatically.
