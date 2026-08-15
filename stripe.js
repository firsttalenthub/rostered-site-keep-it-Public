// lib/stripe.js
// Talks to Stripe's REST API directly over HTTPS. This avoids depending on
// the `stripe` npm package, so the app runs with zero installs. Once you're
// deployed somewhere with real network access, this works exactly the same
// with your real STRIPE_SECRET_KEY.

const https = require('https');
const querystring = require('querystring');
const crypto = require('crypto');

const STRIPE_API_BASE = 'api.stripe.com';

function stripeRequest(method, path, params = {}) {
  return new Promise((resolve, reject) => {
    const secretKey = process.env.STRIPE_SECRET_KEY;
    if (!secretKey) {
      reject(new Error('STRIPE_SECRET_KEY is not set. Add it to your .env file.'));
      return;
    }

    const body = querystring.stringify(params);
    const options = {
      hostname: STRIPE_API_BASE,
      path,
      method,
      headers: {
        Authorization: `Bearer ${secretKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(body),
      },
    };

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          if (res.statusCode >= 400) {
            reject(new Error(parsed.error ? parsed.error.message : `Stripe error ${res.statusCode}`));
          } else {
            resolve(parsed);
          }
        } catch (err) {
          reject(err);
        }
      });
    });

    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

// Creates a Stripe Checkout Session for a one-time or recurring subscription
// charge, depending on which Price ID you pass (set these up in the Stripe
// Dashboard: one Price for "organization access", one for "talent access").
async function createCheckoutSession({ priceId, mode, accountType, accountId, successUrl, cancelUrl }) {
  return stripeRequest('POST', '/v1/checkout/sessions', {
    mode, // 'payment' for one-off, 'subscription' for annual/recurring
    'line_items[0][price]': priceId,
    'line_items[0][quantity]': 1,
    success_url: successUrl,
    cancel_url: cancelUrl,
    'metadata[accountType]': accountType,
    'metadata[accountId]': accountId,
  });
}

// Verifies the Stripe-Signature header on incoming webhooks so random POSTs
// to /api/webhooks/stripe can't fake a paid subscription.
function verifyWebhookSignature(rawBody, signatureHeader, webhookSecret) {
  if (!signatureHeader || !webhookSecret) return false;
  const parts = Object.fromEntries(
    signatureHeader.split(',').map((p) => p.split('='))
  );
  const timestamp = parts.t;
  const signature = parts.v1;
  if (!timestamp || !signature) return false;

  const signedPayload = `${timestamp}.${rawBody}`;
  const expected = crypto.createHmac('sha256', webhookSecret).update(signedPayload).digest('hex');

  try {
    return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(signature, 'hex'));
  } catch {
    return false;
  }
}

module.exports = { createCheckoutSession, verifyWebhookSignature, stripeRequest };
