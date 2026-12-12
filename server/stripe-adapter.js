'use strict';

/**
 * Stripe Sandbox Adapter for SafeDraft's 4 Stripe capabilities:
 *   1. Billing Meters    -> stripe.billing.meterEvents.create
 *   2. Upcoming Previews -> stripe.invoices.createPreview
 *   3. Draft Invoices    -> stripe.invoices.create / finalizeInvoice
 *   4. Credit Notes      -> stripe.creditNotes.create
 *
 * When STRIPE_SECRET_KEY (sk_test_...) and the `stripe` package are available,
 * live Stripe Sandbox calls can be executed alongside the SafeDraft Guardrail.
 * Otherwise, it runs in zero-dependency local simulation mode.
 */
function createStripeAdapter() {
  var apiKey = process.env.STRIPE_SECRET_KEY || '';
  var stripeClient = null;
  var stripeLoadError = null;

  if (apiKey && apiKey.indexOf('sk_test_') === 0) {
    try {
      var Stripe = require('stripe');
      stripeClient = new Stripe(apiKey);
    } catch (err) {
      stripeLoadError = err.message;
    }
  }

  function isLive() {
    return Boolean(stripeClient);
  }

  async function recordMeterEvent(customerId, value, eventName) {
    if (!stripeClient) {
      return { simulated: true };
    }
    return stripeClient.billing.meterEvents.create({
      event_name: eventName || 'api_request_units',
      payload: {
        stripe_customer_id: customerId,
        value: String(value)
      }
    });
  }

  async function previewUpcomingInvoice(customerId) {
    if (!stripeClient) {
      return { simulated: true };
    }
    return stripeClient.invoices.createPreview({
      customer: customerId
    });
  }

  async function finalizeDraftInvoice(stripeInvoiceId) {
    if (!stripeClient || !stripeInvoiceId) {
      return { simulated: true };
    }
    return stripeClient.invoices.finalizeInvoice(stripeInvoiceId);
  }

  async function createPreBillCreditNote(stripeInvoiceId, amountCents, memo) {
    if (!stripeClient || !stripeInvoiceId) {
      return { simulated: true };
    }
    return stripeClient.creditNotes.create({
      invoice: stripeInvoiceId,
      amount: amountCents,
      reason: 'order_change',
      memo: memo || 'SafeDraft pre-bill anomaly adjustment'
    });
  }

  return {
    isLive: isLive,
    stripeLoadError: stripeLoadError,
    recordMeterEvent: recordMeterEvent,
    previewUpcomingInvoice: previewUpcomingInvoice,
    finalizeDraftInvoice: finalizeDraftInvoice,
    createPreBillCreditNote: createPreBillCreditNote
  };
}

module.exports = {
  createStripeAdapter: createStripeAdapter
};
