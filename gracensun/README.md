# Gracen Rae website

The source code for gracensun.com, replacing the Wix site. It has:

- A one-page site: About, Offerings, a solarpunk communities map, Booking and Contact
- Online booking with real availability, so the same time can't be booked twice
- Payment through Stripe Checkout, which shows Apple Pay automatically on Safari and iOS
- An interactive map and timeline of solarpunk communities

No packages to install. It needs Node.js 18 or newer.

## Run it on your computer

```bash
cp .env.example .env      # then add your Stripe test keys
node server.js            # open http://localhost:3000
```

## Things to edit

| What | Where |
|---|---|
| Offerings, prices, durations | `data/offerings.json` (prices are in cents: `16000` = $160). Solarpunkify Your Home is set at $160 for 60 minutes; the workshop price is still a placeholder. |
| Which offerings are bookable | `"bookable": true/false` in `data/offerings.json` |
| Your weekly hours | `data/availability.json`. Days are `0` = Sunday to `6` = Saturday, with times in Mountain Time. `leadHours` is the minimum notice, and `horizonDays` is how far ahead people can book. |
| Email, location, social links | `public/site.json` (links stay hidden while they're empty) |
| About text | `public/index.html`, in the `#about` section. **This is a draft based on your Wix statement, so replace it with your own words.** |
| Portrait | Save your photo as `public/images/portrait.jpg`. The page leaves the slot out until the file exists. |
| Communities on the map | `data/communities.geojson`. Coordinates are `[longitude, latitude]`. |
| Privacy policy | `public/privacy.html`. Paste your current policy there. |

### Community impact figures

Each community has `impact` fields (`members`, `renewablePercent`, `foodPercent`, `source`) that are left empty on purpose. Nothing was invented. When you add a sourced number, the detail panel draws it as a bar chart automatically. Until then it says the figures are being gathered. Locations are approximate, so check founded years and focus tags before launch.

## Stripe and Apple Pay

1. Create a Stripe account. Copy the **secret key** (Developers > API keys) into `STRIPE_SECRET_KEY`.
2. Add a webhook endpoint at `https://YOUR-DOMAIN/api/webhook` with these events:
   `checkout.session.completed`, `checkout.session.expired`,
   `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`.
   Copy its signing secret into `STRIPE_WEBHOOK_SECRET`.
3. Turn on Apple Pay under Settings > Payment methods. This site uses Stripe-hosted Checkout, so Apple Pay needs no domain registration.
4. Set `SITE_URL` to your real address (for example `https://www.gracensun.com`).

To test webhooks locally with the Stripe CLI: `stripe listen --forward-to localhost:3000/api/webhook`.

How a paid booking works: the time is held for 35 minutes while the person is in Checkout. The webhook marks it confirmed when payment succeeds and releases it if Checkout expires. Free bookings (commission calls) are confirmed right away.

## Booking notifications (optional)

To get an email for every confirmed booking, create a free account at resend.com, verify your domain, and fill in `RESEND_API_KEY`, `NOTIFY_EMAIL` and `FROM_EMAIL`. Without these, bookings still appear in the server log, in `data/bookings.json`, and (for paid ones) in your Stripe dashboard.

## Hosting

Wix can't run this site. It only hosts its own sites or plain static files, and booking and payments need a running Node server. Keep the domain at Wix and point it at a small host.

### Recommended: Railway (about $5 a month)

1. Put this folder in a GitHub repository (private is fine).
2. On railway.com, choose the Hobby plan, then New Project > Deploy from GitHub and pick the repo. Railway detects Node and runs `npm start`.
3. Add a **Volume** to the service, mounted at `/data`.
4. Under Variables, add `BOOKINGS_PATH=/data/bookings.json`, `SITE_URL=https://www.gracensun.com`, your Stripe keys and, optionally, the Resend settings.
5. Under Settings > Networking, add the custom domain `www.gracensun.com` (and `gracensun.com`). Railway shows the DNS records to create.

Render also works: a Starter web service plus a 1 GB disk mounted at `/data`, with the same `BOOKINGS_PATH`.

Serverless hosts like Vercel or Netlify won't keep the bookings file. If you'd rather use one of them, swap the file for a database such as Supabase or Turso.

### Pointing gracensun.com from Wix

In Wix, go to Domains > (your domain) > Manage DNS Records. Replace the A record and the `www` CNAME with the values your new host gives you. **Leave the MX records alone** so your email keeps working. Once the new site loads at gracensun.com, you can cancel the Wix Premium site plan and keep paying only for the domain.

Before switching, back up anything you need from Wix (bookings, client list, form submissions).

## What's in the box

```
server.js            web server, availability, booking, Stripe Checkout, webhook
data/                offerings, hours, communities, bookings
public/index.html    the page
public/styles.css    design tokens and layout (palette notes at the top)
public/app.js        day-cycle sky and sun, offerings, contact
public/book.js       booking flow
public/map.js        MapLibre map, filters, community details, founding timeline
public/booked.html   confirmation page after booking or checkout
```

The map uses MapLibre GL and free OpenFreeMap tiles, so it needs no API key. Fonts are Gloock (headings) and Hanken Grotesk (text) from Google Fonts.
