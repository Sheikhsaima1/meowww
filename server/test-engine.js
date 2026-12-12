'use strict';

var assert = require('assert');
var Engine = require('../src/safedraft-engine');

function runTests() {
  var state = Engine.createInitialState();
  var acme = Engine.getAccount(state, 'cus_acme_uk');
  var summary = Engine.computeInvoiceSummary(acme);

  // Slide 6 exact numbers: $240 baseline + $620 retry spike = $860 total ($620 disputable)
  assert.strictEqual(summary.baselineUsd, 240.00);
  assert.strictEqual(summary.spikeGrossUsd, 620.00);
  assert.strictEqual(summary.grossTotalUsd, 860.00);
  assert.strictEqual(summary.disputableUsd, 620.00);
  assert.strictEqual(summary.guardrailLocked, true);

  // Slide 10 Hard Trust Guardrail: premature finalization MUST be blocked
  var blocked = Engine.finalizeAndPay(state, 'cus_acme_uk');
  assert.strictEqual(blocked.ok, false);
  assert.strictEqual(blocked.blockedByGuardrail, true);

  // Step 3: Buyer questions line item -> stays locked
  var questioned = Engine.questionLineItem(state, 'cus_acme_uk', 'li_acme_spike_nov14', 'Retry loop verified');
  assert.strictEqual(questioned.ok, true);
  assert.strictEqual(questioned.summary.guardrailLocked, true);

  // Step 4: Issue full $620 pre-bill credit note -> unlocks finalization, net $240
  var credited = Engine.applyCreditNote(state, 'cus_acme_uk', 'li_acme_spike_nov14', 620.00, 'Full anomaly waiver');
  assert.strictEqual(credited.ok, true);
  assert.strictEqual(credited.summary.netPayableUsd, 240.00);
  assert.strictEqual(credited.summary.guardrailLocked, false);

  // Finalize & collect cleanly on Stripe test card
  var settled = Engine.finalizeAndPay(state, 'cus_acme_uk');
  assert.strictEqual(settled.ok, true);
  assert.strictEqual(settled.paymentRecord.amountPaidUsd, 240.00);
  assert.strictEqual(settled.summary.isPaid, true);
  assert.ok(state.transactions.length >= 6);

  // Add international customer with personal/company profile + update profile + record transaction bill
  var added = Engine.addCustomerAccount(state, {
    name: 'Horizon AI Labs Ltd',
    country: 'Canada (CAD/USD)',
    contactName: 'Liam Vance',
    email: 'liam@horizonailabs.ca',
    taxId: 'CA-BN-84920192',
    targetConsumer: 'B2B AI SaaS Consumer',
    expectedBaselineCalls: 100000
  });
  assert.strictEqual(added.ok, true);
  assert.strictEqual(added.account.profile.contactName, 'Liam Vance');

  var updated = Engine.updateCustomerProfile(state, added.account.id, { monthlyBudgetUsd: 750 });
  assert.strictEqual(updated.ok, true);
  assert.strictEqual(updated.account.profile.monthlyBudgetUsd, 750);

  var tx = Engine.recordTransactionBill(state, added.account.id, 'Manual Onboarding Fee', 99.00, 'INVOICE_SETTLEMENT');
  assert.strictEqual(tx.ok, true);
  assert.strictEqual(tx.transaction.netUsd, 99.00);

  console.log('All SafeDraft engine tests passed.');
}

runTests();
