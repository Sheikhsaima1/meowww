(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.SafeDraftEngine = factory();
  }
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var UNIT_PRICE_USD = 0.002; // $0.002 per metered API call ($2.00 per 1,000 calls)

  var SPIKE_PROFILES = {
    infinite_retry: {
      type: 'infinite_retry',
      label: 'Infinite Retry Loop',
      description: 'Failed webhook calls multiplying API events rapidly',
      defaultCalls: 310000,
      endpoint: '/v1/webhooks/dispatch',
      severity: 'critical',
      suggestedCreditRatio: 1.0
    },
    runaway_script: {
      type: 'runaway_script',
      label: 'Runaway Script',
      description: 'Uncapped developer cron job exhausting token limits',
      defaultCalls: 195000,
      endpoint: '/v1/ai/completions',
      severity: 'high',
      suggestedCreditRatio: 0.85
    },
    bot_surge: {
      type: 'bot_surge',
      label: 'Bot Traffic Surge',
      description: 'Unfiltered automated scraping hitting metered endpoints',
      defaultCalls: 240000,
      endpoint: '/v1/search/query',
      severity: 'high',
      suggestedCreditRatio: 0.75
    },
    baseline: {
      type: 'baseline',
      label: 'Normal Baseline Traffic',
      description: 'Expected steady B2B production API usage',
      defaultCalls: 30000,
      endpoint: '/v1/core/events',
      severity: 'normal',
      suggestedCreditRatio: 0
    }
  };

  function roundCents(amountUsd) {
    return Math.round(amountUsd * 100) / 100;
  }

  function formatUsd(amount) {
    return '$' + Number(amount || 0).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
  }

  function createApiLogEntry(capability, method, path, status, summary, payload) {
    return {
      id: 'req_' + Math.random().toString(36).slice(2, 10),
      timestamp: new Date().toISOString(),
      capability: capability,
      method: method,
      path: path,
      status: status,
      summary: summary,
      payload: payload
    };
  }

  function createInitialState() {
    var accounts = [
      {
        id: 'cus_acme_uk',
        name: 'Acme Global AI Ltd',
        country: 'United Kingdom (GBP/USD)',
        plan: 'Enterprise Metered API',
        unitPriceUsd: UNIT_PRICE_USD,
        expectedBaselineCalls: 120000,
        spikeThresholdMultiplier: 1.8,
        testCard: { brand: 'Visa', last4: '4242', exp: '12/28', mode: 'Stripe Test Card' },
        meterId: 'mtr_api_calls_global',
        billingPeriod: 'Nov 1 – Nov 30, 2026',
        profile: {
          contactName: 'Sarah Jenkins',
          contactTitle: 'VP of Engineering',
          email: 'billing@acmeglobal.co.uk',
          phone: '+44 20 7946 0821',
          taxId: 'GB-849201944',
          address: '42 Bishopsgate, London EC2N 4AH, UK',
          industry: 'Enterprise AI & LLM APIs',
          targetConsumer: 'B2B AI Platform Consumer',
          monthlyBudgetUsd: 500
        },
        invoice: {
          id: 'in_draft_nov_acme',
          number: 'SD-2026-1104',
          status: 'locked_for_review', // draft_preview | locked_for_review | ready_to_settle | paid
          workflowStep: 2, // 1: Preview Draft, 2: Flag Spikes, 3: Question Line, 4: Adjust & Pay
          lineItems: [
            {
              id: 'li_acme_base',
              kind: 'baseline',
              title: 'Normal Baseline Usage • 120,000 API Calls (Expected)',
              sourceType: 'baseline',
              calls: 120000,
              unitPriceUsd: UNIT_PRICE_USD,
              amountUsd: 240.00,
              timestamp: '2026-11-14T08:00:00Z',
              flagged: false,
              status: 'verified', // verified | flagged | questioned | credited | approved
              reason: 'Matches 30-day rolling B2B baseline',
              creditAppliedUsd: 0
            },
            {
              id: 'li_acme_spike_nov14',
              kind: 'spike',
              title: 'Flagged Spike Activity • 310,000 Retry Calls (Nov 14 Anomaly)',
              sourceType: 'infinite_retry',
              calls: 310000,
              unitPriceUsd: UNIT_PRICE_USD,
              amountUsd: 620.00,
              timestamp: '2026-11-14T03:18:00Z',
              flagged: true,
              status: 'flagged',
              reason: 'Infinite Retry Loop detected on /v1/webhooks/dispatch (2.58x baseline burst)',
              creditAppliedUsd: 0
            }
          ],
          creditNotes: [],
          paymentRecord: null
        }
      },
      {
        id: 'cus_nordic_de',
        name: 'NordicCloud GmbH',
        country: 'Germany (EU B2B)',
        plan: 'Scale Token & API Meter',
        unitPriceUsd: UNIT_PRICE_USD,
        expectedBaselineCalls: 180000,
        spikeThresholdMultiplier: 1.8,
        testCard: { brand: 'Mastercard', last4: '4444', exp: '08/29', mode: 'Stripe Test Card' },
        meterId: 'mtr_api_calls_global',
        billingPeriod: 'Nov 1 – Nov 30, 2026',
        profile: {
          contactName: 'Lukas Weber',
          contactTitle: 'Head of Finance Ops',
          email: 'billing@nordiccloud.de',
          phone: '+49 30 901820',
          taxId: 'DE-319482710',
          address: 'Friedrichstrasse 114A, 10117 Berlin, Germany',
          industry: 'Cloud Infrastructure SaaS',
          targetConsumer: 'EU Enterprise DevOps Consumer',
          monthlyBudgetUsd: 650
        },
        invoice: {
          id: 'in_draft_nov_nordic',
          number: 'SD-2026-1109',
          status: 'locked_for_review',
          workflowStep: 3,
          lineItems: [
            {
              id: 'li_nordic_base',
              kind: 'baseline',
              title: 'Normal Baseline Usage • 180,000 API Calls (Expected)',
              sourceType: 'baseline',
              calls: 180000,
              unitPriceUsd: UNIT_PRICE_USD,
              amountUsd: 360.00,
              timestamp: '2026-11-15T10:00:00Z',
              flagged: false,
              status: 'verified',
              reason: 'Within expected EU production band',
              creditAppliedUsd: 0
            },
            {
              id: 'li_nordic_cron',
              kind: 'spike',
              title: 'Flagged Spike Activity • 195,000 Cron Calls (Nov 15 Anomaly)',
              sourceType: 'runaway_script',
              calls: 195000,
              unitPriceUsd: UNIT_PRICE_USD,
              amountUsd: 390.00,
              timestamp: '2026-11-15T01:42:00Z',
              flagged: true,
              status: 'questioned',
              reason: 'Buyer questioned: staging cron job left uncapped overnight',
              creditAppliedUsd: 0
            }
          ],
          creditNotes: [],
          paymentRecord: null
        }
      },
      {
        id: 'cus_kuroda_jp',
        name: 'Kuroda FinTech KK',
        country: 'Japan (APAC B2B)',
        plan: 'Enterprise Metered API',
        unitPriceUsd: UNIT_PRICE_USD,
        expectedBaselineCalls: 95000,
        spikeThresholdMultiplier: 1.8,
        testCard: { brand: 'Visa', last4: '0002', exp: '04/28', mode: 'Stripe Test Card' },
        meterId: 'mtr_api_calls_global',
        billingPeriod: 'Nov 1 – Nov 30, 2026',
        profile: {
          contactName: 'Kenji Kuroda',
          contactTitle: 'Chief Technology Officer',
          email: 'billing@kuroda.jp',
          phone: '+81 3 5555 0199',
          taxId: 'JP-502918341',
          address: 'Marunouchi 1-6-5, Chiyoda-ku, Tokyo, Japan',
          industry: 'Cross-Border FinTech',
          targetConsumer: 'APAC Payment Gateway Consumer',
          monthlyBudgetUsd: 400
        },
        invoice: {
          id: 'in_draft_nov_kuroda',
          number: 'SD-2026-1112',
          status: 'ready_to_settle',
          workflowStep: 4,
          lineItems: [
            {
              id: 'li_kuroda_base',
              kind: 'baseline',
              title: 'Normal Baseline Usage • 95,000 API Calls (Expected)',
              sourceType: 'baseline',
              calls: 95000,
              unitPriceUsd: UNIT_PRICE_USD,
              amountUsd: 190.00,
              timestamp: '2026-11-16T09:30:00Z',
              flagged: false,
              status: 'verified',
              reason: 'Normal APAC settlement traffic',
              creditAppliedUsd: 0
            }
          ],
          creditNotes: [],
          paymentRecord: null
        }
      }
    ];

    var apiLogs = [
      createApiLogEntry(
        'Billing Meters',
        'POST',
        '/v1/billing/meter_events',
        200,
        'Recorded 310,000 retry calls for Acme Global AI Ltd (anomaly flagged)',
        {
          event_name: 'api_request_units',
          payload: { stripe_customer_id: 'cus_acme_uk', value: '310000', source: 'infinite_retry' }
        }
      ),
      createApiLogEntry(
        'Upcoming Previews',
        'POST',
        '/v1/invoices/create_preview',
        200,
        'Generated live draft breakdown: $240.00 baseline + $620.00 held spike',
        {
          customer: 'cus_acme_uk',
          preview_total: 86000,
          disputable_amount: 62000
        }
      ),
      createApiLogEntry(
        'Draft Invoices',
        'POST',
        '/v1/invoices',
        200,
        'Draft invoice in_draft_nov_acme held by SafeDraft Hard Trust Guardrail',
        {
          id: 'in_draft_nov_acme',
          auto_advance: false,
          status: 'draft',
          metadata: { safedraft_lock: 'true', unresolved_anomalies: '1' }
        }
      )
    ];

    var transactions = [
      {
        id: 'txn_oct_acme_01',
        accountId: 'cus_acme_uk',
        customerName: 'Acme Global AI Ltd',
        invoiceNumber: 'SD-2026-1002',
        description: 'October Metered API Settlement (115,000 calls)',
        type: 'INVOICE_SETTLEMENT',
        grossUsd: 230.00,
        creditUsd: 0.00,
        netUsd: 230.00,
        paymentMethod: 'Visa •••• 4242',
        status: 'SETTLED',
        timestamp: '2026-10-31T23:55:00Z'
      },
      {
        id: 'txn_nov_acme_hold',
        accountId: 'cus_acme_uk',
        customerName: 'Acme Global AI Ltd',
        invoiceNumber: 'SD-2026-1104',
        description: 'Nov 14 Webhook Retry Spike Auto-Lock (310,000 calls)',
        type: 'GUARDRAIL_BLOCK',
        grossUsd: 860.00,
        creditUsd: 0.00,
        netUsd: 860.00,
        paymentMethod: 'Visa •••• 4242',
        status: 'HELD_FOR_REVIEW',
        timestamp: '2026-11-14T03:18:10Z'
      },
      {
        id: 'txn_oct_nordic_01',
        accountId: 'cus_nordic_de',
        customerName: 'NordicCloud GmbH',
        invoiceNumber: 'SD-2026-1011',
        description: 'October Scale Token Settlement (175,000 calls)',
        type: 'INVOICE_SETTLEMENT',
        grossUsd: 350.00,
        creditUsd: 0.00,
        netUsd: 350.00,
        paymentMethod: 'Mastercard •••• 4444',
        status: 'SETTLED',
        timestamp: '2026-10-31T22:10:00Z'
      },
      {
        id: 'txn_nov_nordic_hold',
        accountId: 'cus_nordic_de',
        customerName: 'NordicCloud GmbH',
        invoiceNumber: 'SD-2026-1109',
        description: 'Nov 15 Uncapped Cron Script Hold (195,000 calls)',
        type: 'GUARDRAIL_BLOCK',
        grossUsd: 750.00,
        creditUsd: 0.00,
        netUsd: 750.00,
        paymentMethod: 'Mastercard •••• 4444',
        status: 'HELD_FOR_REVIEW',
        timestamp: '2026-11-15T01:42:15Z'
      },
      {
        id: 'txn_oct_kuroda_01',
        accountId: 'cus_kuroda_jp',
        customerName: 'Kuroda FinTech KK',
        invoiceNumber: 'SD-2026-1018',
        description: 'October Enterprise API Settlement (92,000 calls)',
        type: 'INVOICE_SETTLEMENT',
        grossUsd: 184.00,
        creditUsd: 0.00,
        netUsd: 184.00,
        paymentMethod: 'Visa •••• 0002',
        status: 'SETTLED',
        timestamp: '2026-10-31T18:30:00Z'
      }
    ];

    return {
      activeAccountId: 'cus_acme_uk',
      accounts: accounts,
      transactions: transactions,
      apiLogs: apiLogs,
      metrics: {
        preChargeVisibilityPct: 100,
        supportTicketReductionPct: 85,
        surpriseChargebacks: 0
      }
    };
  }

  function getAccount(state, accountId) {
    var targetId = accountId || state.activeAccountId;
    for (var i = 0; i < state.accounts.length; i++) {
      if (state.accounts[i].id === targetId) {
        return state.accounts[i];
      }
    }
    return state.accounts[0];
  }

  function computeInvoiceSummary(account) {
    var inv = account.invoice;
    var baselineCalls = 0;
    var baselineUsd = 0;
    var spikeCalls = 0;
    var spikeGrossUsd = 0;
    var creditsUsd = 0;
    var unresolvedItems = [];
    var questionedItems = [];

    for (var i = 0; i < inv.lineItems.length; i++) {
      var item = inv.lineItems[i];
      if (item.kind === 'baseline') {
        baselineCalls += item.calls;
        baselineUsd = roundCents(baselineUsd + item.amountUsd);
      } else {
        spikeCalls += item.calls;
        spikeGrossUsd = roundCents(spikeGrossUsd + item.amountUsd);
      }

      creditsUsd = roundCents(creditsUsd + (item.creditAppliedUsd || 0));

      if (item.status === 'flagged' || item.status === 'questioned') {
        unresolvedItems.push(item);
      }
      if (item.status === 'questioned') {
        questionedItems.push(item);
      }
    }

    var grossTotalUsd = roundCents(baselineUsd + spikeGrossUsd);
    var netPayableUsd = roundCents(Math.max(0, grossTotalUsd - creditsUsd));
    var disputableUsd = 0;
    for (var j = 0; j < unresolvedItems.length; j++) {
      disputableUsd = roundCents(disputableUsd + Math.max(0, unresolvedItems[j].amountUsd - (unresolvedItems[j].creditAppliedUsd || 0)));
    }

    var guardrailLocked = unresolvedItems.length > 0 && inv.status !== 'paid';

    return {
      baselineCalls: baselineCalls,
      baselineUsd: baselineUsd,
      spikeCalls: spikeCalls,
      spikeGrossUsd: spikeGrossUsd,
      grossTotalUsd: grossTotalUsd,
      creditsUsd: creditsUsd,
      netPayableUsd: netPayableUsd,
      disputableUsd: disputableUsd,
      unresolvedCount: unresolvedItems.length,
      questionedCount: questionedItems.length,
      guardrailLocked: guardrailLocked,
      isPaid: inv.status === 'paid'
    };
  }

  function syncInvoiceLifecycle(account) {
    var summary = computeInvoiceSummary(account);
    var inv = account.invoice;
    if (inv.status === 'paid') {
      inv.workflowStep = 4;
      return summary;
    }
    if (summary.unresolvedCount > 0) {
      inv.status = 'locked_for_review';
      inv.workflowStep = summary.questionedCount > 0 ? 3 : 2;
    } else {
      inv.status = 'ready_to_settle';
      inv.workflowStep = summary.creditsUsd > 0 ? 4 : 4;
    }
    return summary;
  }

  function recordUsageEvent(state, accountId, profileKey, customCalls) {
    var account = getAccount(state, accountId);
    if (account.invoice.status === 'paid') {
      return {
        ok: false,
        error: 'Current billing period invoice is already settled. Reset demo or switch account to ingest new events.'
      };
    }

    var profile = SPIKE_PROFILES[profileKey] || SPIKE_PROFILES.infinite_retry;
    var calls = typeof customCalls === 'number' && customCalls > 0 ? Math.round(customCalls) : profile.defaultCalls;
    var amountUsd = roundCents(calls * account.unitPriceUsd);
    var isSpike = profileKey !== 'baseline' && calls >= Math.round(account.expectedBaselineCalls * 0.5);

    var lineId = 'li_' + Math.random().toString(36).slice(2, 9);
    var newItem = {
      id: lineId,
      kind: isSpike ? 'spike' : 'baseline',
      title: isSpike
        ? 'Flagged Spike Activity • ' + calls.toLocaleString('en-US') + ' Calls (' + profile.label + ')'
        : 'Normal Baseline Usage • ' + calls.toLocaleString('en-US') + ' API Calls (Expected)',
      sourceType: profile.type,
      calls: calls,
      unitPriceUsd: account.unitPriceUsd,
      amountUsd: amountUsd,
      timestamp: new Date().toISOString(),
      flagged: isSpike,
      status: isSpike ? 'flagged' : 'verified',
      reason: isSpike
        ? profile.label + ' detected on ' + profile.endpoint + ' — held by SafeDraft anomaly gate'
        : profile.description,
      creditAppliedUsd: 0
    };

    account.invoice.lineItems.push(newItem);
    var summary = syncInvoiceLifecycle(account);
    if (!Array.isArray(state.transactions)) state.transactions = [];
    state.transactions.unshift({
      id: 'txn_' + Math.random().toString(36).slice(2, 10),
      accountId: account.id,
      customerName: account.name,
      invoiceNumber: account.invoice.number,
      description: 'Pre-Bill Credit Note (' + creditNote.id + '): ' + creditNote.reason,
      type: 'CREDIT_NOTE',
      grossUsd: summary.grossTotalUsd,
      creditUsd: applied,
      netUsd: summary.netPayableUsd,
      paymentMethod: account.testCard.brand + ' •••• ' + account.testCard.last4,
      status: 'CREDIT_APPLIED',
      timestamp: new Date().toISOString()
    });

    state.apiLogs.unshift(
      createApiLogEntry(
        'Billing Meters',
        'POST',
        '/v1/billing/meter_events',
        200,
        'Ingested ' + calls.toLocaleString('en-US') + ' calls (' + profile.label + ') for ' + account.name,
        {
          event_name: 'api_request_units',
          payload: {
            stripe_customer_id: account.id,
            value: String(calls),
            endpoint: profile.endpoint,
            anomaly_detected: isSpike
          }
        }
      ),
      createApiLogEntry(
        'Upcoming Previews',
        'POST',
        '/v1/invoices/create_preview',
        200,
        'Updated draft preview: ' + formatUsd(summary.grossTotalUsd) + ' total (' + formatUsd(summary.disputableUsd) + ' disputable)',
        {
          customer: account.id,
          invoice: account.invoice.id,
          amount_due: Math.round(summary.netPayableUsd * 100),
          guardrail_locked: summary.guardrailLocked
        }
      )
    );

    return { ok: true, lineItem: newItem, summary: summary };
  }

  function questionLineItem(state, accountId, lineItemId, note) {
    var account = getAccount(state, accountId);
    if (account.invoice.status === 'paid') {
      return { ok: false, error: 'Cannot question a line item on an already paid invoice.' };
    }

    var target = null;
    for (var i = 0; i < account.invoice.lineItems.length; i++) {
      if (account.invoice.lineItems[i].id === lineItemId) {
        target = account.invoice.lineItems[i];
        break;
      }
    }
    if (!target) {
      return { ok: false, error: 'Line item not found.' };
    }

    target.flagged = true;
    target.status = 'questioned';
    target.reason = (note && note.trim()) ? note.trim() : 'Buyer placed pre-bill hold for anomaly verification';
    var summary = syncInvoiceLifecycle(account);
    if (!Array.isArray(state.transactions)) state.transactions = [];
    state.transactions.unshift({
      id: 'txn_' + Math.random().toString(36).slice(2, 10),
      accountId: account.id,
      customerName: account.name,
      invoiceNumber: account.invoice.number,
      description: 'Buyer Pre-Bill Hold (' + target.id + '): ' + target.reason,
      type: 'GUARDRAIL_BLOCK',
      grossUsd: summary.grossTotalUsd,
      creditUsd: summary.creditsUsd,
      netUsd: summary.netPayableUsd,
      paymentMethod: account.testCard.brand + ' •••• ' + account.testCard.last4,
      status: 'HELD_FOR_REVIEW',
      timestamp: new Date().toISOString()
    });

    state.apiLogs.unshift(
      createApiLogEntry(
        'Draft Invoices',
        'POST',
        '/v1/invoices/' + account.invoice.id,
        200,
        'Pre-bill hold placed on line ' + target.id + ' — invoice finalization locked',
        {
          invoice: account.invoice.id,
          auto_advance: false,
          metadata: {
            held_line_item: target.id,
            dispute_note: target.reason,
            safedraft_lock: 'true'
          }
        }
      )
    );

    return { ok: true, lineItem: target, summary: summary };
  }

  function applyCreditNote(state, accountId, lineItemId, creditUsd, reason) {
    var account = getAccount(state, accountId);
    if (account.invoice.status === 'paid') {
      return { ok: false, error: 'Invoice is already settled.' };
    }

    var target = null;
    for (var i = 0; i < account.invoice.lineItems.length; i++) {
      if (account.invoice.lineItems[i].id === lineItemId) {
        target = account.invoice.lineItems[i];
        break;
      }
    }
    if (!target) {
      return { ok: false, error: 'Line item not found.' };
    }

    var maxCredit = roundCents(target.amountUsd);
    var requested = typeof creditUsd === 'number' ? roundCents(creditUsd) : maxCredit;
    var applied = Math.max(0, Math.min(maxCredit, requested));

    target.creditAppliedUsd = applied;
    target.status = 'credited';
    target.reason = (reason && reason.trim())
      ? reason.trim()
      : 'Pre-bill credit note issued (' + formatUsd(applied) + ' deducted prior to capture)';

    var creditNote = {
      id: 'cn_' + Math.random().toString(36).slice(2, 10),
      invoiceId: account.invoice.id,
      lineItemId: target.id,
      amountUsd: applied,
      reason: target.reason,
      createdAt: new Date().toISOString()
    };
    account.invoice.creditNotes.push(creditNote);

    var summary = syncInvoiceLifecycle(account);
    if (!Array.isArray(state.transactions)) state.transactions = [];
    state.transactions.unshift({
      id: 'txn_' + Math.random().toString(36).slice(2, 10),
      accountId: account.id,
      customerName: account.name,
      invoiceNumber: account.invoice.number,
      description: 'Pre-Bill Credit Note (' + creditNote.id + '): ' + creditNote.reason,
      type: 'CREDIT_NOTE',
      grossUsd: summary.grossTotalUsd,
      creditUsd: applied,
      netUsd: summary.netPayableUsd,
      paymentMethod: account.testCard.brand + ' •••• ' + account.testCard.last4,
      status: 'CREDIT_APPLIED',
      timestamp: new Date().toISOString()
    });

    state.apiLogs.unshift(
      createApiLogEntry(
        'Credit Notes',
        'POST',
        '/v1/credit_notes',
        200,
        'Issued ' + formatUsd(applied) + ' pre-bill credit note on ' + account.invoice.number + ' (New net: ' + formatUsd(summary.netPayableUsd) + ')',
        {
          id: creditNote.id,
          invoice: account.invoice.id,
          amount: Math.round(applied * 100),
          credit_amount: Math.round(applied * 100),
          reason: 'order_change',
          memo: creditNote.reason
        }
      )
    );

    return { ok: true, creditNote: creditNote, summary: summary };
  }

  function approveLineItem(state, accountId, lineItemId, note) {
    var account = getAccount(state, accountId);
    if (account.invoice.status === 'paid') {
      return { ok: false, error: 'Invoice is already settled.' };
    }

    var target = null;
    for (var i = 0; i < account.invoice.lineItems.length; i++) {
      if (account.invoice.lineItems[i].id === lineItemId) {
        target = account.invoice.lineItems[i];
        break;
      }
    }
    if (!target) {
      return { ok: false, error: 'Line item not found.' };
    }

    target.status = 'approved';
    target.reason = (note && note.trim()) ? note.trim() : 'Buyer verified legitimate usage burst and cleared hold';
    var summary = syncInvoiceLifecycle(account);
    if (!Array.isArray(state.transactions)) state.transactions = [];
    state.transactions.unshift({
      id: 'txn_' + Math.random().toString(36).slice(2, 10),
      accountId: account.id,
      customerName: account.name,
      invoiceNumber: account.invoice.number,
      description: 'Pre-Bill Credit Note (' + creditNote.id + '): ' + creditNote.reason,
      type: 'CREDIT_NOTE',
      grossUsd: summary.grossTotalUsd,
      creditUsd: applied,
      netUsd: summary.netPayableUsd,
      paymentMethod: account.testCard.brand + ' •••• ' + account.testCard.last4,
      status: 'CREDIT_APPLIED',
      timestamp: new Date().toISOString()
    });

    state.apiLogs.unshift(
      createApiLogEntry(
        'Draft Invoices',
        'POST',
        '/v1/invoices/' + account.invoice.id,
        200,
        'Buyer approved line ' + target.id + ' (' + formatUsd(target.amountUsd) + ')',
        {
          invoice: account.invoice.id,
          metadata: {
            approved_line_item: target.id,
            safedraft_lock: String(summary.guardrailLocked)
          }
        }
      )
    );

    return { ok: true, lineItem: target, summary: summary };
  }

  function finalizeAndPay(state, accountId) {
    var account = getAccount(state, accountId);
    var summary = computeInvoiceSummary(account);

    if (account.invoice.status === 'paid') {
      return { ok: false, error: 'Invoice is already paid.' };
    }

    if (summary.guardrailLocked) {
      if (!Array.isArray(state.transactions)) state.transactions = [];
      state.transactions.unshift({
        id: 'txn_' + Math.random().toString(36).slice(2, 10),
        accountId: account.id,
        customerName: account.name,
        invoiceNumber: account.invoice.number,
        description: 'Blocked Unapproved Charge (' + summary.unresolvedCount + ' flagged item)',
        type: 'GUARDRAIL_BLOCK',
        grossUsd: summary.grossTotalUsd,
        creditUsd: summary.creditsUsd,
        netUsd: summary.netPayableUsd,
        paymentMethod: account.testCard.brand + ' •••• ' + account.testCard.last4,
        status: 'BLOCKED_409',
        timestamp: new Date().toISOString()
      });

      state.apiLogs.unshift(
        createApiLogEntry(
          'Draft Invoices',
          'POST',
          '/v1/invoices/' + account.invoice.id + '/finalize',
          409,
          'BLOCKED by Hard Trust Guardrail: ' + summary.unresolvedCount + ' unresolved anomaly (' + formatUsd(summary.disputableUsd) + ')',
          {
            error: {
              code: 'safedraft_guardrail_locked',
              message: 'Zero Unapproved Charges: Resolve or credit flagged lines before finalization.',
              unresolved_count: summary.unresolvedCount,
              disputable_amount: Math.round(summary.disputableUsd * 100)
            }
          }
        )
      );

      return {
        ok: false,
        blockedByGuardrail: true,
        error: 'Hard Trust Guardrail blocked finalization: ' + summary.unresolvedCount + ' flagged line item(s) totaling ' + formatUsd(summary.disputableUsd) + ' must be credited or approved first.',
        summary: summary
      };
    }

    account.invoice.status = 'paid';
    account.invoice.workflowStep = 4;
    account.invoice.paymentRecord = {
      paymentIntentId: 'pi_' + Math.random().toString(36).slice(2, 12),
      amountPaidUsd: summary.netPayableUsd,
      cardBrand: account.testCard.brand,
      cardLast4: account.testCard.last4,
      paidAt: new Date().toISOString()
    };

    if (!Array.isArray(state.transactions)) state.transactions = [];
    state.transactions.unshift({
      id: 'txn_' + Math.random().toString(36).slice(2, 10),
      accountId: account.id,
      customerName: account.name,
      invoiceNumber: account.invoice.number,
      description: 'Clean Invoice Settlement (' + account.invoice.paymentRecord.paymentIntentId + ')',
      type: 'INVOICE_SETTLEMENT',
      grossUsd: summary.grossTotalUsd,
      creditUsd: summary.creditsUsd,
      netUsd: summary.netPayableUsd,
      paymentMethod: account.testCard.brand + ' •••• ' + account.testCard.last4,
      status: 'SETTLED',
      timestamp: account.invoice.paymentRecord.paidAt
    });

    state.apiLogs.unshift(
      createApiLogEntry(
        'Draft Invoices',
        'POST',
        '/v1/invoices/' + account.invoice.id + '/finalize',
        200,
        'Finalized & settled ' + formatUsd(summary.netPayableUsd) + ' cleanly via ' + account.testCard.brand + ' •••• ' + account.testCard.last4,
        {
          id: account.invoice.id,
          status: 'paid',
          amount_paid: Math.round(summary.netPayableUsd * 100),
          payment_intent: account.invoice.paymentRecord.paymentIntentId,
          credits_applied: Math.round(summary.creditsUsd * 100)
        }
      )
    );

    return {
      ok: true,
      paymentRecord: account.invoice.paymentRecord,
      summary: computeInvoiceSummary(account)
    };
  }

  function addCustomerAccount(state, payload) {
    var name = String((payload && payload.name) || '').trim();
    if (!name) return { ok: false, error: 'Company / Customer name is required.' };
    var country = String((payload && payload.country) || 'United States (USD)').trim();
    var baseCalls = Math.max(10000, Number((payload && payload.expectedBaselineCalls) || 100000));
    var baseUsd = roundCents(baseCalls * UNIT_PRICE_USD);
    var newId = 'cus_' + Math.random().toString(36).slice(2, 8);
    var invNum = 'SD-2026-' + Math.floor(1120 + Math.random() * 800);

    var newAccount = {
      id: newId,
      name: name,
      country: country,
      plan: (payload && payload.plan) || 'Enterprise Metered API',
      unitPriceUsd: UNIT_PRICE_USD,
      expectedBaselineCalls: baseCalls,
      spikeThresholdMultiplier: Number((payload && payload.spikeThresholdMultiplier) || 1.8),
      testCard: {
        brand: (payload && payload.cardBrand) || 'Visa',
        last4: (payload && payload.cardLast4) || '4242',
        exp: '12/28',
        mode: 'Stripe Test Card'
      },
      meterId: 'mtr_api_calls_global',
      billingPeriod: 'Nov 1 – Nov 30, 2026',
      profile: {
        contactName: String((payload && payload.contactName) || 'Primary Billing Contact').trim(),
        contactTitle: String((payload && payload.contactTitle) || 'Finance & Engineering Lead').trim(),
        email: String((payload && payload.email) || ('billing@' + name.toLowerCase().replace(/[^a-z0-9]/g, '') + '.com')).trim(),
        phone: String((payload && payload.phone) || '+1 415 555 0140').trim(),
        taxId: String((payload && payload.taxId) || 'US-94-3829104').trim(),
        address: String((payload && payload.address) || country).trim(),
        industry: String((payload && payload.industry) || 'B2B SaaS & APIs').trim(),
        targetConsumer: String((payload && payload.targetConsumer) || 'Enterprise API Consumer').trim(),
        monthlyBudgetUsd: Number((payload && payload.monthlyBudgetUsd) || roundCents(baseUsd * 2))
      },
      invoice: {
        id: 'in_draft_' + newId,
        number: invNum,
        status: 'ready_to_settle',
        workflowStep: 4,
        lineItems: [
          {
            id: 'li_' + newId,
            kind: 'baseline',
            title: 'Normal Baseline Usage • ' + baseCalls.toLocaleString('en-US') + ' API Calls (Expected)',
            sourceType: 'baseline',
            calls: baseCalls,
            unitPriceUsd: UNIT_PRICE_USD,
            amountUsd: baseUsd,
            timestamp: new Date().toISOString(),
            flagged: false,
            status: 'verified',
            reason: 'Initial onboarded B2B production baseline',
            creditAppliedUsd: 0
          }
        ],
        creditNotes: [],
        paymentRecord: null
      }
    };

    state.accounts.push(newAccount);
    if (!Array.isArray(state.transactions)) state.transactions = [];
    state.transactions.unshift({
      id: 'txn_' + Math.random().toString(36).slice(2, 10),
      accountId: newAccount.id,
      customerName: newAccount.name,
      invoiceNumber: invNum,
      description: 'Account Onboarded · Initial Baseline Draft (' + baseCalls.toLocaleString('en-US') + ' calls)',
      type: 'DRAFT_CREATED',
      grossUsd: baseUsd,
      creditUsd: 0.00,
      netUsd: baseUsd,
      paymentMethod: newAccount.testCard.brand + ' •••• ' + newAccount.testCard.last4,
      status: 'DRAFT_READY',
      timestamp: new Date().toISOString()
    });

    return { ok: true, account: newAccount };
  }

  function updateCustomerProfile(state, accountId, patch) {
    var account = getAccount(state, accountId);
    if (!account) return { ok: false, error: 'Account not found.' };
    if (!account.profile) account.profile = {};
    var fields = ['contactName', 'contactTitle', 'email', 'phone', 'taxId', 'address', 'industry', 'targetConsumer', 'monthlyBudgetUsd'];
    for (var i = 0; i < fields.length; i++) {
      var key = fields[i];
      if (patch && patch[key] !== undefined && patch[key] !== '') {
        account.profile[key] = key === 'monthlyBudgetUsd' ? Number(patch[key]) : String(patch[key]).trim();
      }
    }
    if (patch && patch.companyName) account.name = String(patch.companyName).trim();
    if (patch && patch.country) account.country = String(patch.country).trim();
    return { ok: true, account: account };
  }

  function recordTransactionBill(state, accountId, description, amountUsd, kind) {
    var account = getAccount(state, accountId);
    var amt = roundCents(Number(amountUsd || 0));
    if (amt <= 0) return { ok: false, error: 'Amount must be greater than $0.00.' };
    var txKind = kind || 'INVOICE_SETTLEMENT';
    if (!Array.isArray(state.transactions)) state.transactions = [];
    var tx = {
      id: 'txn_' + Math.random().toString(36).slice(2, 10),
      accountId: account.id,
      customerName: account.name,
      invoiceNumber: account.invoice.number,
      description: (description && description.trim()) ? description.trim() : 'Manual B2B Usage / Service Bill',
      type: txKind,
      grossUsd: amt,
      creditUsd: 0.00,
      netUsd: amt,
      paymentMethod: account.testCard.brand + ' •••• ' + account.testCard.last4,
      status: txKind === 'GUARDRAIL_BLOCK' ? 'HELD_FOR_REVIEW' : 'SETTLED',
      timestamp: new Date().toISOString()
    };
    state.transactions.unshift(tx);
    return { ok: true, transaction: tx };
  }

  return {
    UNIT_PRICE_USD: UNIT_PRICE_USD,
    SPIKE_PROFILES: SPIKE_PROFILES,
    formatUsd: formatUsd,
    roundCents: roundCents,
    createInitialState: createInitialState,
    getAccount: getAccount,
    computeInvoiceSummary: computeInvoiceSummary,
    recordUsageEvent: recordUsageEvent,
    questionLineItem: questionLineItem,
    applyCreditNote: applyCreditNote,
    approveLineItem: approveLineItem,
    finalizeAndPay: finalizeAndPay,
    addCustomerAccount: addCustomerAccount,
    updateCustomerProfile: updateCustomerProfile,
    recordTransactionBill: recordTransactionBill
  };
}));
