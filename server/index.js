'use strict';

var http = require('http');
var fs = require('fs');
var path = require('path');

function loadDotEnv(envPath) {
  try {
    if (!fs.existsSync(envPath)) return;
    var lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line || line.charAt(0) === '#') continue;
      var eq = line.indexOf('=');
      if (eq <= 0) continue;
      var key = line.slice(0, eq).trim();
      var val = line.slice(eq + 1).trim();
      if ((val.charAt(0) === '"' && val.charAt(val.length - 1) === '"') ||
          (val.charAt(0) === "'" && val.charAt(val.length - 1) === "'")) {
        val = val.slice(1, -1);
      }
      if (key && !process.env[key]) {
        process.env[key] = val;
      }
    }
  } catch (err) {
    // Ignore .env parse issues
  }
}

var ROOT_DIR = path.resolve(__dirname, '..');
loadDotEnv(path.join(ROOT_DIR, '.env'));

var Engine = require('../src/safedraft-engine');
var { createStripeAdapter } = require('./stripe-adapter');

var PORT = Number(process.env.PORT || 4173);
var IS_VERCEL = Boolean(process.env.VERCEL);
var DATA_DIR = IS_VERCEL ? path.join('/tmp', 'billguard-data') : path.join(ROOT_DIR, 'data');
var DATA_FILE = path.join(DATA_DIR, 'billguard-db.json');
var stripe = createStripeAdapter();
var sseClients = [];

function loadPersistedState() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      var parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
      if (parsed && Array.isArray(parsed.accounts) && parsed.accounts.length > 0) {
        return parsed;
      }
    }
  } catch (err) {
    // Fall back to fresh initial state if corrupt
  }
  var initial = Engine.createInitialState();
  saveStateToDisk(initial);
  return initial;
}

function saveStateToDisk(nextState) {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(DATA_FILE, JSON.stringify(nextState, null, 2), 'utf8');
  } catch (err) {
    // Non-fatal write warning
  }
}

function broadcastState(reason) {
  var payload = 'event: state\ndata: ' + JSON.stringify({ reason: reason || 'update', state: state }) + '\n\n';
  for (var i = sseClients.length - 1; i >= 0; i--) {
    try {
      sseClients[i].write(payload);
    } catch (e) {
      sseClients.splice(i, 1);
    }
  }
}

function persistAndBroadcast(reason) {
  saveStateToDisk(state);
  broadcastState(reason);
}

var state = loadPersistedState();

var MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon'
};

function sendJson(res, statusCode, payload) {
  var body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function readJsonBody(req) {
  if (req.body !== undefined && req.body !== null && !Buffer.isBuffer(req.body)) {
    if (typeof req.body === 'object') return Promise.resolve(req.body);
    if (typeof req.body === 'string') {
      try {
        return Promise.resolve(req.body ? JSON.parse(req.body) : {});
      } catch (err) {
        return Promise.reject(new Error('Invalid JSON payload'));
      }
    }
  }
  return new Promise(function (resolve, reject) {
    var chunks = [];
    req.on('data', function (chunk) { chunks.push(chunk); });
    req.on('end', function () {
      var raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function buildAiChatReply(rawMessage, persona, sb, attachment) {
  var msg = String(rawMessage || '').toLowerCase();
  var isB2B = persona === 'b2b';
  var s = sb || { hasSpike: true, heldByBuyer: true, creditAppliedUsd: 0, settled: false };
  var spikeUsd = s.hasSpike ? 620 : 0;
  var gross = 240 + spikeUsd;
  var net = Math.max(0, gross - (s.creditAppliedUsd || 0));
  var locked = s.hasSpike && (s.creditAppliedUsd || 0) < 620 && !s.settled;

  if (attachment && attachment.name) {
    var sizeKb = Math.max(1, Math.round((attachment.sizeBytes || 0) / 1024));
    if (attachment.kind === 'image') {
      return {
        ok: true,
        text: isB2B
          ? 'Attached screenshot "' + attachment.name + '" (' + sizeKb + ' KB) cross-checked against #INV-2026-089. Meter meter_evt #9041 confirms $240.00 baseline + $620.00 disputable retry burst.'
          : 'I received your photo "' + attachment.name + '" (' + sizeKb + ' KB). Cross-checking it against your draft #INV-2026-089: only $240.00 is normal usage and $620.00 is locked as a spike anomaly.',
        suggestedAction: locked ? { type: 'apply_credit', label: 'Apply -$620.00 Credit Note' } : (s.settled ? null : { type: 'settle', label: 'Collect $240.00 Now' })
      };
    }

    var preview = String(attachment.textPreview || '');
    var lineCount = preview ? preview.split(/\r?\n/).filter(Boolean).length : 0;
    var hasAnomalyKeyword = /retry|spike|429|error|webhook|bot|timeout/i.test(preview);
    return {
      ok: true,
      text: isB2B
        ? 'Parsed file "' + attachment.name + '" (' + sizeKb + ' KB' + (lineCount ? ', ' + lineCount + ' sampled lines' : '') + '). ' + (hasAnomalyKeyword ? 'Detected retry/anomaly signatures matching the $620.00 spike on #INV-2026-089.' : 'No extra anomalies beyond #INV-2026-089.')
        : 'I scanned your file "' + attachment.name + '" (' + sizeKb + ' KB). ' + (hasAnomalyKeyword ? 'It shows the same retry/error burst behind the $620.00 spike — you can waive it now.' : 'Everything matches your protected #INV-2026-089 draft.'),
      suggestedAction: locked ? { type: 'apply_credit', label: 'Apply -$620.00 Credit Note' } : { type: 'hold_line', label: 'Confirm Buyer Hold' }
    };
  }

  if (msg.indexOf('credit') !== -1 || msg.indexOf('waive') !== -1 || msg.indexOf('refund') !== -1 || msg.indexOf('fix') !== -1) {
    if (!locked) {
      return {
        ok: true,
        text: isB2B
          ? 'Credit Note cn_nov14_waiver (-$620.00) is already applied on #INV-2026-089. Net settlement is $' + net.toFixed(2) + '.'
          : 'Good news — the $620.00 spike waiver is already applied! You are only responsible for your $' + net.toFixed(2) + ' baseline usage.',
        suggestedAction: s.settled ? null : { type: 'settle', label: 'Collect $240.00 Now' }
      };
    }
    return {
      ok: true,
      text: isB2B
        ? 'Ready to issue Stripe Credit Note (-$620.00) against line item li_retry_nov14 (310,000 webhook retries). Applying this unlocks finalization at $240.00.'
        : 'I verified that the extra $620.00 came from a Nov 14 webhook retry loop, not normal usage. Click below to apply an instant -$620.00 pre-bill credit note before your card is charged!',
      suggestedAction: { type: 'apply_credit', label: 'Apply -$620.00 Credit Note' }
    };
  }

  if (msg.indexOf('hold') !== -1 || msg.indexOf('dispute') !== -1 || msg.indexOf('question') !== -1) {
    return {
      ok: true,
      text: locked
        ? (isB2B
          ? 'Hard Trust Guardrail is active (auto_advance: false). Line item #INV-2026-089-SPIKE ($620.00) is held for B2B finance review and returns HTTP 409 on premature capture.'
          : 'Your $620.00 spike is already on hold! Bill-Guard blocks any card charge while a questionable line is under review.')
        : 'No questionable lines are currently active on #INV-2026-089. You can simulate a new retry spike anytime to test the hold gate.',
      suggestedAction: locked ? { type: 'hold_line', label: 'Confirm Buyer Hold' } : { type: 'simulate_spike', label: 'Simulate Retry Spike' }
    };
  }

  if (msg.indexOf('pay') !== -1 || msg.indexOf('collect') !== -1 || msg.indexOf('settle') !== -1 || msg.indexOf('approve') !== -1) {
    if (locked) {
      return {
        ok: true,
        text: isB2B
          ? 'Blocked (HTTP 409 safedraft_guardrail_locked): $620.00 disputable spike remains unresolved. Apply the pre-bill credit note first to unlock Stripe test-card settlement.'
          : 'I cannot charge your card yet because the $620.00 anomaly is still locked by our Hard Trust Guardrail. Apply the -$620.00 credit note first so you only pay $240.00.',
        suggestedAction: { type: 'apply_credit', label: 'Apply -$620.00 Credit Note' }
      };
    }
    return {
      ok: true,
      text: s.settled
        ? 'Invoice #INV-2026-089 is already settled cleanly at $240.00 with zero surprise chargebacks.'
        : 'Guardrail cleared! Net payable is $' + net.toFixed(2) + '. Ready for clean Stripe test-card collection.',
      suggestedAction: s.settled ? { type: 'reset', label: 'Reset Demo' } : { type: 'settle', label: 'Settle $240.00 Cleanly' }
    };
  }

  if (msg.indexOf('spike') !== -1 || msg.indexOf('why') !== -1 || msg.indexOf('high') !== -1 || msg.indexOf('bill') !== -1 || msg.indexOf('status') !== -1) {
    if (s.settled) {
      return {
        ok: true,
        text: isB2B
          ? 'Status: SETTLED_CLEANLY (#INV-2026-089). Baseline $240.00 collected after -$620.00 pre-bill credit note.'
          : 'Your bill is settled cleanly at $240.00! The $620.00 spike was waived before your card was ever charged.',
        suggestedAction: { type: 'reset', label: 'Reset Demo Scenario' }
      };
    }
    if (locked) {
      return {
        ok: true,
        text: isB2B
          ? 'Draft #INV-2026-089 is LOCKED ($860.00 gross / $620.00 disputable). Telemetry meter_evt #9041 detected 310,000 failed webhook retries on Nov 14 (2.58x baseline).'
          : 'Your normal usage is only $240.00 (120,000 API calls), plus a $620.00 spike from a Nov 14 webhook retry loop. Bill-Guard locked the draft so you will NOT be charged $860.00 automatically.',
        suggestedAction: { type: 'apply_credit', label: 'Waive $620.00 Spike Now' }
      };
    }
    return {
      ok: true,
      text: isB2B
        ? 'Draft #INV-2026-089 is READY_TO_SETTLE at $' + net.toFixed(2) + ' after pre-bill credit adjustment.'
        : 'Your draft bill is verified at $' + net.toFixed(2) + ' with the $620.00 spike already removed.',
      suggestedAction: { type: 'settle', label: 'Approve & Collect $240.00' }
    };
  }

  return {
    ok: true,
    text: isB2B
      ? 'Bill-Guard B2B Ops Copilot active on #INV-2026-089 (Net: $' + net.toFixed(2) + ', State: ' + (s.settled ? 'PAID' : (locked ? 'LOCKED' : 'READY')) + '). Ask to inspect spikes, apply credit notes, check HTTP 409 guardrails, or settle.'
      : 'Hi! I am the Bill-Guard AI Assistant. Your current draft is $' + net.toFixed(2) + ' (' + (locked ? '$620.00 spike safely held for review' : 'verified & ready') + '). Ask me why your bill spiked, how holds work, or say "apply credit"!',
    suggestedAction: locked ? { type: 'apply_credit', label: 'Apply -$620.00 Credit Note' } : null
  };
}

function serveStatic(reqPath, res) {
  var cleanPath = reqPath === '/' ? '/index.html' : reqPath.split('?')[0];
  var resolved = path.normalize(path.join(ROOT_DIR, cleanPath));
  if (resolved.indexOf(ROOT_DIR) !== 0) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.readFile(resolved, function (err, content) {
    if (err) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    var ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    res.end(content);
  });
}

async function handleApi(req, res) {
  var urlPath = req.url.split('?')[0];

  if (req.method === 'GET' && urlPath === '/api/health') {
    return sendJson(res, 200, {
      ok: true,
      service: 'safedraft-pre-bill-guard',
      stripeLive: stripe.isLive(),
      stripeLoadError: stripe.stripeLoadError,
      persistence: 'json-file',
      realtimeClients: sseClients.length
    });
  }

  if (req.method === 'GET' && urlPath === '/api/stream') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive'
    });
    var initEvent = (IS_VERCEL ? 'retry: 4000\n' : '') + 'event: state\ndata: ' + JSON.stringify({ reason: 'connected', state: state }) + '\n\n';
    if (IS_VERCEL) {
      res.end(initEvent);
      return;
    }
    res.write(initEvent);
    sseClients.push(res);
    var hb = setInterval(function () {
      try { res.write(': keepalive\n\n'); } catch (e) {}
    }, 25000);
    req.on('close', function () {
      clearInterval(hb);
      var idx = sseClients.indexOf(res);
      if (idx !== -1) sseClients.splice(idx, 1);
    });
    return;
  }

  if (req.method === 'GET' && urlPath === '/api/state') {
    return sendJson(res, 200, state);
  }

  var body;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    return sendJson(res, 400, { ok: false, error: err.message });
  }

  if (req.method === 'POST' && urlPath === '/api/events') {
    var evRes = Engine.recordUsageEvent(state, body.accountId, body.profile, body.calls);
    if (evRes.ok && stripe.isLive() && process.env.STRIPE_CUSTOMER_ID) {
      try {
        await stripe.recordMeterEvent(process.env.STRIPE_CUSTOMER_ID, evRes.lineItem.calls);
      } catch (e) {
        // Keep local state consistent while surfacing error metadata if needed
      }
    }
    if (evRes.ok) persistAndBroadcast('meter_event');
    return sendJson(res, evRes.ok ? 200 : 400, Object.assign({}, evRes, { state: state }));
  }

  if (req.method === 'POST' && urlPath === '/api/credit-notes') {
    var cnRes = Engine.applyCreditNote(state, body.accountId, body.lineItemId, body.amountUsd, body.reason);
    if (cnRes.ok) persistAndBroadcast('credit_note');
    return sendJson(res, cnRes.ok ? 200 : 400, Object.assign({}, cnRes, { state: state }));
  }

  if (req.method === 'POST' && urlPath === '/api/reset') {
    state = Engine.createInitialState();
    persistAndBroadcast('reset');
    return sendJson(res, 200, { ok: true, state: state });
  }

  if (req.method === 'POST' && urlPath === '/api/ai-chat') {
    var reply = buildAiChatReply(body.message, body.persona, body.sandbox, body.attachment);
    return sendJson(res, 200, reply);
  }

  if (req.method === 'POST' && urlPath === '/api/auth/login') {
    var email = String(body.email || '').trim().toLowerCase();
    var password = String(body.password || '');
    var role = body.role === 'company' ? 'company' : 'customer';

    if (!email || !password) {
      return sendJson(res, 400, { ok: false, error: 'Email and password are required.' });
    }

    var demoUsers = {
      'billing@acmeglobal.co.uk': { role: 'customer', name: 'Sarah Jenkins', company: 'Acme Global AI Ltd', accountId: 'cus_acme_uk', pass: 'customer123' },
      'billing@nordiccloud.de': { role: 'customer', name: 'Lukas Weber', company: 'NordicCloud GmbH', accountId: 'cus_nordic_de', pass: 'customer123' },
      'billing@kuroda.jp': { role: 'customer', name: 'Kenji Kuroda', company: 'Kuroda FinTech KK', accountId: 'cus_kuroda_jp', pass: 'customer123' },
      'finance@billguard.io': { role: 'company', name: 'Alex Mercer', company: 'Bill-Guard Finance Ops', accountId: null, pass: 'company123' }
    };

    var found = demoUsers[email];
    if (found) {
      if (found.pass !== password || (body.role && found.role !== role)) {
        return sendJson(res, 401, { ok: false, error: 'Invalid credentials or wrong portal role selected.' });
      }
      return sendJson(res, 200, {
        ok: true,
        user: { email: email, role: found.role, name: found.name, company: found.company, accountId: found.accountId }
      });
    }

    // Check if email matches any onboarded customer profile in state.accounts
    if (password.length < 4) {
      return sendJson(res, 401, { ok: false, error: 'Password must be at least 4 characters.' });
    }
    var matchedAcc = null;
    for (var k = 0; k < state.accounts.length; k++) {
      var accProf = state.accounts[k].profile || {};
      if (accProf.email && accProf.email.toLowerCase() === email) {
        matchedAcc = state.accounts[k];
        break;
      }
    }
    if (role === 'customer' && !matchedAcc) {
      var created = Engine.addCustomerAccount(state, {
        name: body.company || (email.split('@')[0].toUpperCase() + ' Workspace'),
        contactName: body.name || email.split('@')[0],
        email: email,
        expectedBaselineCalls: 120000
      });
      if (created.ok) {
        matchedAcc = created.account;
        persistAndBroadcast('customer_signup');
      }
    }
    return sendJson(res, 200, {
      ok: true,
      user: {
        email: email,
        role: role,
        name: (matchedAcc && matchedAcc.profile && matchedAcc.profile.contactName) || body.name || email.split('@')[0],
        company: (matchedAcc && matchedAcc.name) || body.company || (role === 'company' ? 'Bill-Guard Enterprise Ops' : 'Acme Global AI Ltd'),
        accountId: role === 'customer' ? (matchedAcc ? matchedAcc.id : 'cus_acme_uk') : null
      }
    });
  }

  if (req.method === 'POST' && urlPath === '/api/stripe/webhook') {
    var eventType = String(body.type || 'billing.meter.alert');
    var targetAccId = (body.data && body.data.object && body.data.object.customer) || body.accountId || 'cus_acme_uk';
    var targetAcc = Engine.getAccount(state, targetAccId);
    var whResult = { ok: true, received: true, eventType: eventType };

    if (eventType === 'billing.meter.alert' || eventType === 'invoice.upcoming') {
      var calls = Number((body.data && body.data.object && body.data.object.calls) || 310000);
      whResult = Engine.recordUsageEvent(state, targetAcc.id, 'infinite_retry', calls);
    } else if (eventType === 'credit_note.created') {
      var flagged = targetAcc.invoice.lineItems.find(function (li) { return li.status === 'flagged' || li.status === 'questioned'; });
      if (flagged) {
        whResult = Engine.applyCreditNote(state, targetAcc.id, flagged.id, flagged.amountUsd, 'Webhook credit_note.created applied pre-bill');
      }
    } else if (eventType === 'invoice.payment_succeeded') {
      whResult = Engine.finalizeAndPay(state, targetAcc.id);
    }

    state.apiLogs.unshift({
      id: 'wh_' + Math.random().toString(36).slice(2, 10),
      timestamp: new Date().toISOString(),
      capability: 'Stripe Webhook',
      method: 'POST',
      path: '/api/stripe/webhook',
      status: whResult.ok === false && whResult.blockedByGuardrail ? 409 : 200,
      summary: 'Webhook received: ' + eventType + ' for ' + targetAcc.name,
      payload: { type: eventType, customer: targetAcc.id, result_ok: whResult.ok !== false }
    });
    state.lastWebhook = { type: eventType, accountId: targetAcc.id, customerName: targetAcc.name, status: whResult.ok === false ? 'BLOCKED_409' : 'PROCESSED', receivedAt: new Date().toISOString() };
    persistAndBroadcast('webhook_' + eventType);
    return sendJson(res, whResult.blockedByGuardrail ? 409 : 200, Object.assign({ received: true, eventType: eventType }, whResult, { state: state }));
  }

  if (req.method === 'POST' && urlPath === '/api/customers') {
    var addRes = Engine.addCustomerAccount(state, body);
    if (addRes.ok) persistAndBroadcast('customer_added');
    return sendJson(res, addRes.ok ? 200 : 400, Object.assign({}, addRes, { state: state }));
  }

  if (req.method === 'POST' && urlPath === '/api/transactions') {
    var txRes = Engine.recordTransactionBill(state, body.accountId, body.description, body.amountUsd, body.kind);
    if (txRes.ok) persistAndBroadcast('transaction_recorded');
    return sendJson(res, txRes.ok ? 200 : 400, Object.assign({}, txRes, { state: state }));
  }

  var profMatch = urlPath.match(/^\/api\/customers\/([^/]+)\/profile$/);
  if (req.method === 'POST' && profMatch) {
    var profRes = Engine.updateCustomerProfile(state, decodeURIComponent(profMatch[1]), body);
    if (profRes.ok) persistAndBroadcast('profile_updated');
    return sendJson(res, profRes.ok ? 200 : 400, Object.assign({}, profRes, { state: state }));
  }

  var match = urlPath.match(/^\/api\/invoices\/([^/]+)\/(question|approve|finalize)$/);
  if (req.method === 'POST' && match) {
    var accountId = decodeURIComponent(match[1]);
    var action = match[2];
    var result;
    if (action === 'question') {
      result = Engine.questionLineItem(state, accountId, body.lineItemId, body.note);
      if (result.ok) persistAndBroadcast('line_held');
      return sendJson(res, result.ok ? 200 : 400, Object.assign({}, result, { state: state }));
    }
    if (action === 'approve') {
      result = Engine.approveLineItem(state, accountId, body.lineItemId, body.note);
      if (result.ok) persistAndBroadcast('line_approved');
      return sendJson(res, result.ok ? 200 : 400, Object.assign({}, result, { state: state }));
    }
    if (action === 'finalize') {
      result = Engine.finalizeAndPay(state, accountId);
      persistAndBroadcast(result.ok ? 'invoice_settled' : 'guardrail_block');
      var status = result.ok ? 200 : (result.blockedByGuardrail ? 409 : 400);
      return sendJson(res, status, Object.assign({}, result, { state: state }));
    }
  }

  return sendJson(res, 404, { ok: false, error: 'Route not found' });
}

var server = http.createServer(function (req, res) {
  if (req.url.indexOf('/api/') === 0) {
    handleApi(req, res);
    return;
  }
  serveStatic(req.url, res);
});

if (require.main === module) {
  server.listen(PORT, function () {
    console.log('SafeDraft Pre-Bill Guard server listening on http://localhost:' + PORT);
    console.log('Stripe Sandbox mode: ' + (stripe.isLive() ? 'LIVE (sk_test_...)' : 'Local Simulator'));
  });
}

module.exports = {
  handleApi: handleApi,
  serveStatic: serveStatic,
  server: server
};
