(function () {
  'use strict';

  var Engine = window.SafeDraftEngine;
  var STORAGE_KEY = 'safedraft_state_v1';

  var state = loadInitialState();
  var activeApiFilter = 'ALL'; y
  var backendAvailable = false;
  var pendingModalAction = null;

  var WORKFLOW_STEPS = [
    { step: 1, title: 'Preview Draft', desc: 'Inspect live upcoming invoice breakdown.' },
    { step: 2, title: 'Flag Spikes', desc: 'Isolate anomalous usage bursts early.' },
    { step: 3, title: 'Question Line', desc: 'Hold disputed items before finalization.' },
    { step: 4, title: 'Adjust & Pay', desc: 'Apply credit note and settle cleanly.' }
  ];

  var REGION_CODES = {
    cus_acme_uk: 'GB',
    cus_nordic_de: 'DE',
    cus_kuroda_jp: 'JP'
  };

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function loadInitialState() {
    try {
      var saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved) {
        var parsed = JSON.parse(saved);
        if (parsed && Array.isArray(parsed.accounts) && parsed.accounts.length > 0) {
          return parsed;
        }
      }
    } catch (e) {
      // Ignore storage failures
    }
    return Engine.createInitialState();
  }

  function persistState() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      // Ignore storage failures
    }
  }

  function showToast(message, isError) {
    var container = document.getElementById('toastContainer');
    var toast = document.createElement('div');
    toast.className = 'toast' + (isError ? ' toast-error' : '');
    toast.textContent = message;
    container.appendChild(toast);
    window.setTimeout(function () {
      if (toast.parentNode) {
        toast.parentNode.removeChild(toast);
      }
    }, 4200);
  }

  function detectBackend() {
    if (window.location.protocol === 'file:' || typeof window.fetch !== 'function') {
      return;
    }
    window.fetch('/api/health')
      .then(function (res) {
        if (!res.ok) throw new Error('No backend');
        return res.json();
      })
      .then(function (health) {
        backendAvailable = true;
        var badge = document.getElementById('runtimeBadge');
        var textSpan = badge.querySelector('span:last-child');
        if (textSpan) {
          textSpan.textContent = health.stripeLive
            ? 'Stripe Sandbox Live'
            : 'Node Server + Simulator';
        }
        return window.fetch('/api/state');
      })
      .then(function (res) { return res.json(); })
      .then(function (serverState) {
        if (serverState && Array.isArray(serverState.accounts)) {
          state = serverState;
          render();
        }
      })
      .catch(function () {
        backendAvailable = false;
      });
  }

  function postBackend(path, body, localFallbackFn) {
    if (!backendAvailable) {
      var localRes = localFallbackFn();
      persistState();
      render();
      return Promise.resolve(localRes);
    }

    return window.fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    })
      .then(function (res) {
        return res.json().then(function (data) {
          if (data && data.state) {
            state = data.state;
            persistState();
            render();
          }
          return data;
        });
      })
      .catch(function () {
        var fallback = localFallbackFn();
        persistState();
        render();
        return fallback;
      });
  }

  function animateUsdValue(el, targetValue) {
    if (!el) return;
    var startValue = typeof el._usdValue === 'number' ? el._usdValue : 0;
    el._usdValue = targetValue;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      el.textContent = Engine.formatUsd(targetValue);
      return;
    }
    if (Math.abs(targetValue - startValue) < 0.005) {
      el.textContent = Engine.formatUsd(targetValue);
      return;
    }
    var duration = 480;
    var startTime = performance.now();
    if (el._rafId) window.cancelAnimationFrame(el._rafId);

    function step(now) {
      var progress = Math.min(1, (now - startTime) / duration);
      var eased = 1 - Math.pow(1 - progress, 3);
      var current = startValue + (targetValue - startValue) * eased;
      el.textContent = Engine.formatUsd(current);
      if (progress < 1) {
        el._rafId = window.requestAnimationFrame(step);
      } else {
        el.textContent = Engine.formatUsd(targetValue);
        el._rafId = null;
      }
    }
    el._rafId = window.requestAnimationFrame(step);
  }

  function renderKpis() {
    var totalHeld = 0;
    for (var i = 0; i < state.accounts.length; i++) {
      var s = Engine.computeInvoiceSummary(state.accounts[i]);
      totalHeld = Engine.roundCents(totalHeld + s.disputableUsd);
    }
    animateUsdValue(document.getElementById('protectedSpendKpi'), totalHeld);
  }

  function renderAccounts() {
    var container = document.getElementById('accountTabs');
    var active = Engine.getAccount(state);
    var html = '';

    for (var i = 0; i < state.accounts.length; i++) {
      var acc = state.accounts[i];
      var summary = Engine.computeInvoiceSummary(acc);
      var isActive = acc.id === active.id;
      var pillClass = summary.isPaid
        ? 'pill-paid'
        : (summary.guardrailLocked ? 'pill-locked' : 'pill-ready');
      var pillText = summary.isPaid
        ? 'Settled'
        : (summary.guardrailLocked ? 'Locked (' + summary.unresolvedCount + ')' : 'Ready');
      var region = REGION_CODES[acc.id] || 'B2B';

      html += ''
        + '<button type="button" class="account-tab' + (isActive ? ' active' : '') + '" data-account-id="' + escapeHtml(acc.id) + '">'
        + '  <div class="account-tab-top">'
        + '    <span class="account-name-wrap">'
        + '      <span class="region-tag">' + escapeHtml(region) + '</span>'
        + '      <span class="account-name">' + escapeHtml(acc.name) + '</span>'
        + '    </span>'
        + '    <span class="mini-pill ' + pillClass + '">' + escapeHtml(pillText) + '</span>'
        + '  </div>'
        + '  <div class="account-meta">'
        + '    <span>' + escapeHtml(acc.country) + '</span>'
        + '    <strong class="tabular-nums">Net ' + escapeHtml(Engine.formatUsd(summary.netPayableUsd)) + '</strong>'
        + '  </div>'
        + '</button>';
    }

    container.innerHTML = html;
    document.getElementById('topbarAccountName').textContent = active.name;
    document.getElementById('activeCardBadge').textContent =
      active.testCard.brand + ' •••• ' + active.testCard.last4 + ' • ' + active.billingPeriod;
  }

  function renderStepper(account, summary) {
    var statusPill = document.getElementById('invoiceStatusPill');
    if (summary.isPaid) {
      statusPill.className = 'status-pill pill-paid';
      statusPill.textContent = 'Settled Cleanly';
    } else if (summary.guardrailLocked) {
      statusPill.className = 'status-pill pill-locked';
      statusPill.textContent = 'Guardrail Locked • ' + summary.unresolvedCount + ' Flagged';
    } else {
      statusPill.className = 'status-pill pill-ready';
      statusPill.textContent = 'Verified • Ready to Settle';
    }

    var currentStep = account.invoice.workflowStep;
    var html = '';
    for (var i = 0; i < WORKFLOW_STEPS.length; i++) {
      var s = WORKFLOW_STEPS[i];
      var cls = '';
      var isDone = summary.isPaid || s.step < currentStep || (s.step === currentStep && !summary.guardrailLocked);
      if (isDone) {
        cls = ' step-done';
      } else if (s.step === currentStep) {
        cls = ' step-active';
      }

      var stepIndicator = isDone
        ? '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>'
        : String(s.step);

      html += ''
        + '<div class="step-item' + cls + '">'
        + '  <span class="step-num">' + stepIndicator + '</span>'
        + '  <div>'
        + '    <div class="step-title">' + escapeHtml(s.title) + '</div>'
        + '    <div class="step-desc">' + escapeHtml(s.desc) + '</div>'
        + '  </div>'
        + '</div>';
    }

    document.getElementById('workflowStepper').innerHTML = html;
  }

  function renderBreakdown(account, summary) {
    document.getElementById('invoiceNumberMeta').textContent =
      account.invoice.number + ' • ' + account.invoice.id;

    var banner = document.getElementById('guardrailBanner');
    if (summary.isPaid) {
      banner.className = 'guardrail-banner guardrail-paid';
      banner.innerHTML =
        '<svg class="guardrail-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>'
        + '<div><strong>Settled via ' + escapeHtml(account.testCard.brand) + ' •••• ' + escapeHtml(account.testCard.last4) + ':</strong> '
        + escapeHtml(Engine.formatUsd(account.invoice.paymentRecord.amountPaidUsd))
        + ' collected cleanly (<span class="tabular-nums">' + escapeHtml(account.invoice.paymentRecord.paymentIntentId) + '</span>).</div>';
    } else if (summary.guardrailLocked) {
      banner.className = 'guardrail-banner guardrail-locked';
      banner.innerHTML =
        '<svg class="guardrail-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>'
        + '<div><strong>Hard Trust Guardrail Active (Zero Unapproved Charges):</strong> '
        + summary.unresolvedCount + ' flagged anomaly item(s) totaling <strong class="tabular-nums">'
        + escapeHtml(Engine.formatUsd(summary.disputableUsd))
        + '</strong> lock draft invoice finalization until credited or approved.</div>';
    } else {
      banner.className = 'guardrail-banner guardrail-clear';
      banner.innerHTML =
        '<svg class="guardrail-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>'
        + '<div><strong>Guardrail Cleared:</strong> Zero unresolved usage anomalies. Buyer sign-off unlocked for clean Stripe test-card settlement.</div>';
    }

    var gross = Math.max(summary.grossTotalUsd, 1);
    var maxBar = Math.max(summary.baselineUsd, summary.spikeGrossUsd, 1);
    var baselinePct = Math.round((summary.baselineUsd / maxBar) * 100);
    var spikePct = Math.round((summary.spikeGrossUsd / maxBar) * 100);
    var baselineShare = Math.round((summary.baselineUsd / gross) * 100);
    var spikeShare = Math.round((summary.spikeGrossUsd / gross) * 100);

    var barsHtml = ''
      + '<div class="bar-block">'
      + '  <div class="bar-block-top">'
      + '    <span>Normal Baseline Usage • ' + summary.baselineCalls.toLocaleString('en-US') + ' API Calls <span class="bar-share">(' + baselineShare + '% of gross)</span></span>'
      + '    <span class="bar-amount-emerald tabular-nums">' + escapeHtml(Engine.formatUsd(summary.baselineUsd)) + '</span>'
      + '  </div>'
      + '  <div class="bar-track"><div class="bar-fill bar-fill-emerald" style="width:' + baselinePct + '%"></div></div>'
      + '</div>'
      + '<div class="bar-block">'
      + '  <div class="bar-block-top">'
      + '    <span>Flagged Spike Activity • ' + summary.spikeCalls.toLocaleString('en-US') + ' Spike Calls <span class="bar-share">(' + spikeShare + '% of gross)</span></span>'
      + '    <span class="bar-amount-amber tabular-nums">' + escapeHtml(Engine.formatUsd(summary.spikeGrossUsd))
      + (summary.disputableUsd > 0 ? ' • Held for Review' : ' • Resolved') + '</span>'
      + '  </div>'
      + '  <div class="bar-track"><div class="bar-fill bar-fill-amber" style="width:' + spikePct + '%"></div></div>'
      + '</div>';

    document.getElementById('breakdownBars').innerHTML = barsHtml;
    document.getElementById('grossTotalText').textContent =
      Engine.formatUsd(summary.grossTotalUsd) +
      (summary.disputableUsd > 0 ? ' (' + Engine.formatUsd(summary.disputableUsd) + ' Disputable)' : '');
    document.getElementById('creditsTotalText').textContent = '-' + Engine.formatUsd(summary.creditsUsd);
    animateUsdValue(document.getElementById('netPayableText'), summary.netPayableUsd);

    var finalizeBtn = document.getElementById('finalizeBtn');
    var hint = document.getElementById('settlementHint');
    if (summary.isPaid) {
      finalizeBtn.disabled = true;
      finalizeBtn.className = 'btn btn-primary';
      finalizeBtn.textContent = 'Invoice Settled (' + Engine.formatUsd(summary.netPayableUsd) + ')';
      hint.textContent = 'Payment Intent: ' + account.invoice.paymentRecord.paymentIntentId;
    } else if (summary.guardrailLocked) {
      finalizeBtn.disabled = false;
      finalizeBtn.className = 'btn btn-amber';
      finalizeBtn.textContent = 'Test Guardrail Lock (Finalize Blocked)';
      hint.textContent = 'Clicking simulates premature capture blocked by Hard Trust Guardrail.';
    } else {
      finalizeBtn.disabled = false;
      finalizeBtn.className = 'btn btn-emerald';
      finalizeBtn.textContent = 'Finalize & Collect ' + Engine.formatUsd(summary.netPayableUsd);
      hint.textContent = 'Charges ' + account.testCard.brand + ' •••• ' + account.testCard.last4 + ' cleanly.';
    }
  }

  function getLineStatusLabel(status) {
    if (status === 'verified') return { cls: 'pill-ready', text: 'Verified Baseline' };
    if (status === 'flagged') return { cls: 'pill-locked', text: 'Flagged • Held' };
    if (status === 'questioned') return { cls: 'pill-locked', text: 'Questioned • Held' };
    if (status === 'credited') return { cls: 'pill-paid', text: 'Credit Applied' };
    if (status === 'approved') return { cls: 'pill-ready', text: 'Buyer Approved' };
    return { cls: 'pill-ready', text: status };
  }

  function renderLineActionButtons(item) {
    var buttons = '<div class="action-btn-group">';
    if (item.status !== 'questioned' && item.status !== 'credited') {
      buttons += '<button type="button" class="btn btn-sm btn-amber" data-action="question" data-line-id="' + escapeHtml(item.id) + '">Hold</button>';
    }
    if (item.amountUsd > 0 && item.status !== 'credited') {
      buttons += '<button type="button" class="btn btn-sm btn-primary" data-action="credit" data-line-id="' + escapeHtml(item.id) + '">Credit Note</button>';
    }
    if (item.status === 'flagged' || item.status === 'questioned') {
      buttons += '<button type="button" class="btn btn-sm btn-emerald" data-action="approve" data-line-id="' + escapeHtml(item.id) + '">Approve</button>';
    }
    buttons += '</div>';
    return buttons;
  }

  function renderLineItems(account, summary) {
    var container = document.getElementById('lineItemsList');
    var items = account.invoice.lineItems;

    var html = '<table class="line-table"><thead><tr>'
      + '<th>Usage Line Item &amp; Signal Origin</th>'
      + '<th class="align-right">Volume</th>'
      + '<th>Gate Status</th>'
      + '<th class="align-right">Net Amount</th>'
      + (summary.isPaid ? '' : '<th class="align-right">Actions</th>')
      + '</tr></thead><tbody>';

    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      var badge = getLineStatusLabel(item.status);
      var isHeld = item.status === 'flagged' || item.status === 'questioned';
      var netLine = Engine.roundCents(item.amountUsd - (item.creditAppliedUsd || 0));

      html += ''
        + '<tr class="' + (isHeld ? 'line-row-flagged' : '') + '">'
        + '  <td>'
        + '    <div class="line-title">' + escapeHtml(item.title) + '</div>'
        + '    <div class="line-reason">' + escapeHtml(item.reason) + '</div>'
        + '  </td>'
        + '  <td class="align-right tabular-nums">' + item.calls.toLocaleString('en-US') + '</td>'
        + '  <td><span class="mini-pill ' + badge.cls + '">' + escapeHtml(badge.text) + '</span></td>'
        + '  <td class="align-right tabular-nums">'
        + '    <div class="line-amount">' + escapeHtml(Engine.formatUsd(netLine)) + '</div>'
        + (item.creditAppliedUsd > 0
          ? '<div class="line-credit-note">Orig ' + escapeHtml(Engine.formatUsd(item.amountUsd)) + ' (-' + escapeHtml(Engine.formatUsd(item.creditAppliedUsd)) + ')</div>'
          : '')
        + '  </td>'
        + (summary.isPaid ? '' : '<td class="align-right">' + renderLineActionButtons(item) + '</td>')
        + '</tr>';
    }

    html += '</tbody></table>';
    container.innerHTML = html;
  }

  function renderCreditNotes(account) {
    var container = document.getElementById('creditNotesList');
    var notes = account.invoice.creditNotes;
    if (!notes || notes.length === 0) {
      container.innerHTML = '<div class="empty-state">No pre-bill credit notes issued for this invoice yet.</div>';
      return;
    }

    var html = '';
    for (var i = 0; i < notes.length; i++) {
      var cn = notes[i];
      html += ''
        + '<div class="credit-note-row">'
        + '  <div><strong class="mono-badge">' + escapeHtml(cn.id) + '</strong> &nbsp;' + escapeHtml(cn.reason) + '</div>'
        + '  <strong class="text-emerald tabular-nums">-' + escapeHtml(Engine.formatUsd(cn.amountUsd)) + '</strong>'
        + '</div>';
    }
    container.innerHTML = html;
  }

  function renderApiLogs() {
    var container = document.getElementById('apiLogsList');
    var logs = state.apiLogs || [];
    var filtered = [];
    for (var i = 0; i < logs.length; i++) {
      if (activeApiFilter === 'ALL' || logs[i].capability === activeApiFilter) {
        filtered.push(logs[i]);
      }
    }

    if (filtered.length === 0) {
      container.innerHTML = '<div class="empty-state">No API trace entries for this filter yet.</div>';
      return;
    }

    var html = '';
    var limit = Math.min(filtered.length, 10);
    for (var j = 0; j < limit; j++) {
      var log = filtered[j];
      var statusCls = log.status >= 400 ? 'http-409' : 'http-200';
      html += ''
        + '<div class="api-log-entry">'
        + '  <div class="api-log-head">'
        + '    <div class="api-log-route">'
        + '      <span class="mini-pill pill-ready">' + escapeHtml(log.capability) + '</span>'
        + '      <span class="mono-badge">' + escapeHtml(log.method + ' ' + log.path) + '</span>'
        + '      <span class="http-badge ' + statusCls + '">HTTP ' + escapeHtml(log.status) + '</span>'
        + '    </div>'
        + '    <span class="header-meta tabular-nums">' + escapeHtml(log.timestamp.replace('T', ' ').slice(0, 19)) + 'Z</span>'
        + '  </div>'
        + '  <div class="api-log-summary">' + escapeHtml(log.summary) + '</div>'
        + '  <pre class="api-payload">' + escapeHtml(JSON.stringify(log.payload, null, 2)) + '</pre>'
        + '</div>';
    }
    container.innerHTML = html;
  }

  function render() {
    var account = Engine.getAccount(state);
    var summary = Engine.computeInvoiceSummary(account);
    renderKpis();
    renderAccounts();
    renderStepper(account, summary);
    renderBreakdown(account, summary);
    renderLineItems(account, summary);
    renderCreditNotes(account);
    renderApiLogs();
  }

  function openModal(title, bodyHtml, submitLabel, onSubmit) {
    pendingModalAction = onSubmit;
    document.getElementById('modalTitle').textContent = title;
    document.getElementById('modalBody').innerHTML = bodyHtml;
    document.getElementById('modalSubmitBtn').textContent = submitLabel;
    document.getElementById('actionModal').classList.remove('hidden');
  }

  function closeModal() {
    pendingModalAction = null;
    document.getElementById('actionModal').classList.add('hidden');
  }

  function handleLineAction(action, lineId) {
    var account = Engine.getAccount(state);
    var item = null;
    for (var i = 0; i < account.invoice.lineItems.length; i++) {
      if (account.invoice.lineItems[i].id === lineId) {
        item = account.invoice.lineItems[i];
        break;
      }
    }
    if (!item) return;

    if (action === 'question') {
      openModal(
        'Question & Hold Line Item',
        '<p class="card-desc">Placing a buyer pre-bill hold locks draft invoice finalization until resolved.</p>'
        + '<div><label class="field-label" for="disputeReasonInput">Buyer Question / Hold Note</label>'
        + '<input id="disputeReasonInput" class="field-input" type="text" required value="Unexpected webhook retry burst on Nov 14 — requesting credit review" /></div>',
        'Place Pre-Bill Hold',
        function () {
          var note = document.getElementById('disputeReasonInput').value;
          postBackend('/api/invoices/' + account.id + '/question', { lineItemId: lineId, note: note }, function () {
            return Engine.questionLineItem(state, account.id, lineId, note);
          }).then(function () {
            showToast('Line item placed on pre-bill hold. Draft invoice remains locked.');
          });
        }
      );
      return;
    }

    if (action === 'credit') {
      var half = Engine.roundCents(item.amountUsd * 0.5);
      openModal(
        'Issue Pre-Bill Credit Note',
        '<p class="card-desc">Apply an instant deduction prior to payment capture (' + escapeHtml(item.title) + ').</p>'
        + '<div class="preset-row">'
        + '  <button type="button" class="btn btn-sm btn-secondary preset-credit-btn" data-amt="' + item.amountUsd + '">100% Waiver (' + escapeHtml(Engine.formatUsd(item.amountUsd)) + ')</button>'
        + '  <button type="button" class="btn btn-sm btn-secondary preset-credit-btn" data-amt="' + half + '">50% Split (' + escapeHtml(Engine.formatUsd(half)) + ')</button>'
        + '</div>'
        + '<div><label class="field-label" for="creditAmountInput">Credit Amount (USD)</label>'
        + '<input id="creditAmountInput" class="field-input" type="number" step="0.01" min="0.01" max="' + item.amountUsd + '" required value="' + item.amountUsd + '" /></div>'
        + '<div><label class="field-label" for="creditReasonInput">Credit Note Memo</label>'
        + '<input id="creditReasonInput" class="field-input" type="text" required value="Pre-bill waiver for verified anomalous spike" /></div>',
        'Apply Credit Note',
        function () {
          var amt = parseFloat(document.getElementById('creditAmountInput').value);
          var reason = document.getElementById('creditReasonInput').value;
          postBackend('/api/credit-notes', { accountId: account.id, lineItemId: lineId, amountUsd: amt, reason: reason }, function () {
            return Engine.applyCreditNote(state, account.id, lineId, amt, reason);
          }).then(function () {
            triggerPulse(document.getElementById('guardrailBanner'), 'is-celebrating');
            showToast('Applied ' + Engine.formatUsd(amt) + ' pre-bill credit note.');
          });
        }
      );
      return;
    }

    if (action === 'approve') {
      postBackend('/api/invoices/' + account.id + '/approve', { lineItemId: lineId }, function () {
        return Engine.approveLineItem(state, account.id, lineId, 'Buyer verified usage burst and cleared hold');
      }).then(function () {
        triggerPulse(document.getElementById('guardrailBanner'), 'is-celebrating');
        showToast('Line item approved by buyer.');
      });
    }
  }

  function bindEvents() {
    document.getElementById('accountTabs').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-account-id]');
      if (!btn) return;
      state.activeAccountId = btn.getAttribute('data-account-id');
      persistState();
      render();
    });

    document.getElementById('lineItemsList').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-action]');
      if (!btn) return;
      handleLineAction(btn.getAttribute('data-action'), btn.getAttribute('data-line-id'));
    });

    document.querySelectorAll('[data-profile]').forEach(function (btn) {
      btn.addEventListener('click', function (ev) {
        var profile = btn.getAttribute('data-profile');
        var account = Engine.getAccount(state);
        postBackend('/api/events', { accountId: account.id, profile: profile }, function () {
          return Engine.recordUsageEvent(state, account.id, profile);
        }).then(function (res) {
          if (res && !res.ok) {
            showToast(res.error, true);
            return;
          }
          var rect = btn.getBoundingClientRect();
          spawnClickSparks(ev.clientX || rect.left + rect.width / 2, ev.clientY || rect.top + rect.height / 2, profile === 'baseline' ? '#c6f432' : '#f59e0b');
          if (profile !== 'baseline') {
            triggerPulse(document.getElementById('guardrailBanner'), 'is-shaking');
          }
          var label = Engine.SPIKE_PROFILES[profile].label;
          showToast('Metered event ingested: ' + label);
        });
      });
    });

    document.getElementById('finalizeBtn').addEventListener('click', function (ev) {
      var account = Engine.getAccount(state);
      var btn = document.getElementById('finalizeBtn');
      var rect = btn.getBoundingClientRect();
      var cx = ev.clientX || (rect.left + rect.width / 2);
      var cy = ev.clientY || (rect.top + rect.height / 2);

      postBackend('/api/invoices/' + account.id + '/finalize', {}, function () {
        return Engine.finalizeAndPay(state, account.id);
      }).then(function (res) {
        if (res && !res.ok) {
          spawnClickSparks(cx, cy, '#f59e0b');
          triggerPulse(document.getElementById('guardrailBanner'), 'is-shaking');
          triggerPulse(document.getElementById('finalizeBtn'), 'is-shaking');
          showToast(res.error, true);
          return;
        }
        spawnClickSparks(cx, cy, '#c6f432', 14);
        triggerPulse(document.getElementById('guardrailBanner'), 'is-celebrating');
        showToast('Invoice finalized and settled cleanly via Stripe Test Card!');
      });
    });

    document.getElementById('resetDemoBtn').addEventListener('click', function () {
      postBackend('/api/reset', {}, function () {
        state = Engine.createInitialState();
        return { ok: true };
      }).then(function () {
        showToast('Demo state reset to Nov 14 SafeDraft scenario.');
      });
    });

    document.getElementById('apiFilterGroup').addEventListener('click', function (e) {
      var chip = e.target.closest('[data-filter]');
      if (!chip) return;
      activeApiFilter = chip.getAttribute('data-filter');
      document.querySelectorAll('#apiFilterGroup .filter-chip').forEach(function (el) {
        el.classList.toggle('active', el === chip);
      });
      renderApiLogs();
    });

    document.getElementById('modalBody').addEventListener('click', function (e) {
      var preset = e.target.closest('.preset-credit-btn');
      if (!preset) return;
      var input = document.getElementById('creditAmountInput');
      if (input) input.value = preset.getAttribute('data-amt');
    });

    document.getElementById('modalForm').addEventListener('submit', function (e) {
      e.preventDefault();
      if (pendingModalAction) {
        pendingModalAction();
      }
      closeModal();
    });

    document.getElementById('modalCloseBtn').addEventListener('click', closeModal);
    document.getElementById('modalCancelBtn').addEventListener('click', closeModal);

    // Sidebar navigation & mobile toggle
    document.querySelectorAll('.nav-link').forEach(function (link) {
      link.addEventListener('click', function () {
        document.querySelectorAll('.nav-link').forEach(function (el) {
          el.classList.toggle('active', el === link);
        });
        document.getElementById('sidebar').classList.remove('open');
      });
    });

    var mobileBtn = document.getElementById('mobileMenuBtn');
    if (mobileBtn) {
      mobileBtn.addEventListener('click', function () {
        document.getElementById('sidebar').classList.toggle('open');
      });
    }
  }

  function triggerPulse(el, className) {
    if (!el) return;
    el.classList.remove(className);
    void el.offsetWidth;
    el.classList.add(className);
    window.setTimeout(function () {
      el.classList.remove(className);
    }, 700);
  }

  function spawnClickSparks(x, y, color, count) {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    var total = count || 9;
    for (var i = 0; i < total; i++) {
      var spark = document.createElement('span');
      spark.className = 'click-spark';
      var angle = (Math.PI * 2 * i) / total + (Math.random() * 0.4 - 0.2);
      var dist = 26 + Math.random() * 34;
      spark.style.left = x + 'px';
      spark.style.top = y + 'px';
      spark.style.background = color || '#c6f432';
      spark.style.boxShadow = '0 0 8px ' + (color || '#c6f432');
      spark.style.setProperty('--tx', Math.round(Math.cos(angle) * dist) + 'px');
      spark.style.setProperty('--ty', Math.round(Math.sin(angle) * dist) + 'px');
      document.body.appendChild(spark);
      (function (node) {
        window.setTimeout(function () {
          if (node.parentNode) node.parentNode.removeChild(node);
        }, 680);
      }(spark));
    }
  }

  function initMotionLayer() {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    // 1. Tactile click ripple on interactive controls
    document.addEventListener('pointerdown', function (e) {
      var target = e.target.closest('.btn, .account-tab, .sim-btn, .filter-chip, .nav-link');
      if (!target || target.disabled) return;

      var rect = target.getBoundingClientRect();
      var size = Math.max(rect.width, rect.height) * 1.9;
      var ripple = document.createElement('span');
      ripple.className = 'click-ripple';
      ripple.style.width = size + 'px';
      ripple.style.height = size + 'px';
      ripple.style.left = (e.clientX - rect.left) + 'px';
      ripple.style.top = (e.clientY - rect.top) + 'px';
      target.appendChild(ripple);
      window.setTimeout(function () {
        if (ripple.parentNode) ripple.parentNode.removeChild(ripple);
      }, 620);
    });

    // 2. Cursor-reactive radial spotlight across cards
    document.addEventListener('pointermove', function (e) {
      var card = e.target.closest('.card, .kpi-card, .account-tab, .sim-btn');
      if (!card) return;
      var rect = card.getBoundingClientRect();
      card.style.setProperty('--mx', (e.clientX - rect.left) + 'px');
      card.style.setProperty('--my', (e.clientY - rect.top) + 'px');
    });

    // 3. GetLayers-inspired Ambient Depth Swarm & Click Wave Canvas
    var canvas = document.getElementById('ambientLayerCanvas');
    if (!canvas || !canvas.getContext) return;
    var ctx = canvas.getContext('2d');
    var particles = [];
    var waves = [];
    var pointer = { x: -9999, y: -9999 };
    var w = 0;
    var h = 0;

    function resize() {
      w = canvas.width = window.innerWidth;
      h = canvas.height = window.innerHeight;
    }
    resize();
    window.addEventListener('resize', resize);

    for (var i = 0; i < 34; i++) {
      particles.push({
        x: Math.random() * window.innerWidth,
        y: Math.random() * window.innerHeight,
        vx: (Math.random() - 0.5) * 0.32,
        vy: (Math.random() - 0.5) * 0.32,
        r: 1.1 + Math.random() * 1.6,
        lime: i % 3 !== 0
      });
    }

    document.addEventListener('pointermove', function (e) {
      pointer.x = e.clientX;
      pointer.y = e.clientY;
    });

    document.addEventListener('pointerdown', function (e) {
      waves.push({ x: e.clientX, y: e.clientY, r: 4, alpha: 0.45 });
    });

    function drawAuroraRibbons(t) {
      var scrollShift = (window.scrollY || 0) * 0.12;
      var cursorPullX = pointer.x > 0 ? ((pointer.x / Math.max(w, 1)) - 0.5) * 70 : 0;
      var cursorPullY = pointer.y > 0 ? ((pointer.y / Math.max(h, 1)) - 0.5) * 45 : 0;

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';

      var ribbons = [
        { offset: 0.0, width: 110, alpha: 0.085, color: '198, 244, 50', speed: 0.00055, yBase: 0.34 },
        { offset: 1.8, width: 52, alpha: 0.14, color: '198, 244, 50', speed: 0.00075, yBase: 0.36 },
        { offset: 3.1, width: 18, alpha: 0.22, color: '163, 230, 53', speed: 0.00095, yBase: 0.35 }
      ];

      for (var r = 0; r < ribbons.length; r++) {
        var rb = ribbons[r];
        var phase = t * rb.speed + rb.offset;
        var startY = h * (rb.yBase + 0.18 * Math.sin(phase * 0.7)) - scrollShift * 0.4;
        var cp1y = h * (0.12 + 0.22 * Math.cos(phase)) + cursorPullY;
        var cp2y = h * (0.68 + 0.2 * Math.sin(phase * 1.15)) - cursorPullY * 0.7;
        var endY = h * (0.28 + 0.22 * Math.cos(phase * 0.85)) - scrollShift * 0.25;

        var grad = ctx.createLinearGradient(0, startY, w, endY);
        grad.addColorStop(0, 'rgba(' + rb.color + ', 0)');
        grad.addColorStop(0.28, 'rgba(' + rb.color + ', ' + rb.alpha + ')');
        grad.addColorStop(0.65, 'rgba(74, 222, 128, ' + (rb.alpha * 0.9) + ')');
        grad.addColorStop(1, 'rgba(' + rb.color + ', 0)');

        ctx.beginPath();
        ctx.moveTo(-80, startY);
        ctx.bezierCurveTo(
          w * 0.32 + cursorPullX, cp1y,
          w * 0.68 - cursorPullX, cp2y,
          w + 80, endY
        );
        ctx.strokeStyle = grad;
        ctx.lineWidth = rb.width;
        ctx.lineCap = 'round';
        ctx.stroke();
      }

      ctx.restore();
    }

    function tick(now) {
      ctx.clearRect(0, 0, w, h);
      drawAuroraRibbons(now || 0);

      for (var i = 0; i < particles.length; i++) {
        var p = particles[i];
        var dx = p.x - pointer.x;
        var dy = p.y - pointer.y;
        var distSq = dx * dx + dy * dy;
        if (distSq < 19000 && distSq > 1) {
          var force = (1 - Math.sqrt(distSq) / 138) * 0.25;
          p.vx += (dx / Math.sqrt(distSq)) * force;
          p.vy += (dy / Math.sqrt(distSq)) * force;
        }

        p.vx *= 0.985;
        p.vy *= 0.985;
        p.x += p.vx;
        p.y += p.vy;

        if (p.x < 0) p.x = w;
        if (p.x > w) p.x = 0;
        if (p.y < 0) p.y = h;
        if (p.y > h) p.y = 0;

        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fillStyle = p.lime ? 'rgba(198, 244, 50, 0.28)' : 'rgba(255, 255, 255, 0.16)';
        ctx.fill();
      }

      for (var j = waves.length - 1; j >= 0; j--) {
        var wave = waves[j];
        wave.r += 4.2;
        wave.alpha *= 0.92;
        ctx.beginPath();
        ctx.arc(wave.x, wave.y, wave.r, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(198, 244, 50, ' + wave.alpha.toFixed(3) + ')';
        ctx.lineWidth = 1.25;
        ctx.stroke();
        if (wave.alpha < 0.02) waves.splice(j, 1);
      }

      window.requestAnimationFrame(tick);
    }
    window.requestAnimationFrame(tick);
  }

  function initIntroSplash() {
    var splash = document.getElementById('introSplash');
    if (!splash) return;
    var dismiss = function () {
      splash.classList.add('is-done');
    };
    splash.addEventListener('click', dismiss);
    window.setTimeout(dismiss, 720);
  }

  initIntroSplash();
  bindEvents();
  initMotionLayer();
  render();
  detectBackend();
}());
