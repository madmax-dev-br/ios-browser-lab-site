// Fine-grained Google Ads control panel (Controls › App › Google Ads, page/index.html #cp-sub-ads).
// Mirrors APK Browser Lab's ads-panel.js with identical config schema & presets, adapted for GoogleMobileAds iOS
// (GADErrorCode labels, GADMobileAds status, IDFA, App Store defaults, and live Worker runtime updates).
// Zero external dependencies.

import {
  AD_FORMATS, AD_FORMAT_LABELS, AD_LOAD_ERRORS, AD_SHOW_ERRORS, AD_INSPECTOR_ERRORS,
  AD_PRECISION_TYPES, ADS_PRESETS, MAX_AD_RULES,
  defaultAdsConfig, defaultAdRule, sanitizeAdsConfig, sanitizeAdRule, applyAdsPreset, adsBadgeSummary,
} from './lib/google-ads-config.js?b=a6221371b8421b3d05d20e0b9152fbd4ce0784d0';

const LOAD_OUTCOME_OPTIONS = [
  ['fill', 'Fill (success)'],
  ...Object.values(AD_LOAD_ERRORS).map((e) => [String(e.code), `GADError ${e.iosCode} · ${e.iosName.replace('GADError', '')}`]),
];
const FORMAT_OUTCOME_OPTIONS = [['inherit', 'Inherit global'], ...LOAD_OUTCOME_OPTIONS];
const SHOW_OUTCOME_OPTIONS = [
  ['ok', 'Present OK'],
  ...Object.values(AD_SHOW_ERRORS).map((e) => [String(e.code), `GADError ${e.iosCode} · ${e.iosName.replace('GADError', '')}`]),
];
const RULE_SHOW_OPTIONS = [['inherit', 'Inherit format'], ...SHOW_OUTCOME_OPTIONS];
const INSPECTOR_OPTIONS = [
  ['none', 'Open OK (no error)'],
  ...Object.values(AD_INSPECTOR_ERRORS).map((e) => [String(e.code), `Code ${e.iosCode} · ${e.iosName.replace('GADAdInspectorErrorCode', '')}`]),
];
const PRECISION_OPTIONS = Object.entries(AD_PRECISION_TYPES).map(([k, v]) => [k, `${k} · ${v}`]);

function fillSelect(el, options, selected) {
  if (!el) return;
  el.textContent = '';
  for (const [value, label] of options) {
    const opt = el.ownerDocument.createElement('option');
    opt.value = String(value);
    opt.textContent = label;
    if (String(value) === String(selected)) opt.selected = true;
    el.append(opt);
  }
}

function el(doc, tag, cls, text) {
  const node = doc.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function createAdsPanel({ $, doc = globalThis.document, getConfig, onChange, onTrigger, trace = () => {} }) {
  let activeTab = 'sdk';
  let selectedFormat = 'banner';
  let editingRuleId = null;
  let lastRuntimeState = null;

  const current = () => sanitizeAdsConfig(getConfig?.(), { defaultEnabled: true });

  const commit = (next, { presetCustom = false } = {}) => {
    const clean = sanitizeAdsConfig(next, { defaultEnabled: true });
    if (presetCustom && clean.preset !== 'custom') clean.preset = 'custom';
    onChange?.(clean);
    render();
  };

  // ---- Populate static dropdown options ----
  fillSelect($('ads-preset'), [
    ...Object.entries(ADS_PRESETS).map(([k, v]) => [k, v.label]),
    ['custom', 'Custom configuration'],
  ], 'fill');
  fillSelect($('ads-init-state'), [
    ['READY', 'READY (GADAdapterInitializationStateReady)'],
    ['NOT_READY', 'NOT_READY (GADAdapterInitializationStateNotReady)'],
    ['TIMEOUT', 'TIMEOUT (withhold callback)'],
  ], 'READY');
  fillSelect($('ads-extra-adapter-state'), [['READY', 'READY'], ['NOT_READY', 'NOT_READY']], 'READY');
  fillSelect($('ads-inspector-err'), INSPECTOR_OPTIONS, 'none');
  fillSelect($('ads-global-outcome'), LOAD_OUTCOME_OPTIONS, 'fill');
  fillSelect($('ads-paid-precision'), PRECISION_OPTIONS, '1');
  fillSelect($('ads-format-select'), AD_FORMATS.map((f) => [f, AD_FORMAT_LABELS[f]]), selectedFormat);
  fillSelect($('ads-fmt-outcome'), FORMAT_OUTCOME_OPTIONS, 'inherit');
  fillSelect($('ads-fmt-show'), SHOW_OUTCOME_OPTIONS, 'ok');
  fillSelect($('ads-rule-format'), [['any', 'Any format'], ...AD_FORMATS.map((f) => [f, AD_FORMAT_LABELS[f]])], 'any');
  fillSelect($('ads-rule-outcome'), FORMAT_OUTCOME_OPTIONS, 'inherit');
  fillSelect($('ads-rule-show'), RULE_SHOW_OPTIONS, 'inherit');

  // ---- Sub-tab switching (SDK | Formats | Rules | Events) ----
  const TABS = ['sdk', 'formats', 'rules', 'events'];
  const switchTab = (tab) => {
    if (!TABS.includes(tab)) return;
    activeTab = tab;
    for (const id of TABS) {
      const btn = $(`ads-tab-${id}`), pane = $(`ads-pane-${id}`);
      const on = id === activeTab;
      if (btn) { btn.classList.toggle('is-active', on); btn.setAttribute('aria-selected', String(on)); btn.tabIndex = on ? 0 : -1; }
      if (pane) pane.hidden = !on;
    }
  };
  for (let i = 0; i < TABS.length; i++) {
    const id = TABS[i], btn = $(`ads-tab-${id}`);
    if (!btn) continue;
    btn.addEventListener('click', () => switchTab(id));
    btn.addEventListener('keydown', (e) => {
      let next = -1;
      if (e.key === 'ArrowRight') next = (i + 1) % TABS.length;
      else if (e.key === 'ArrowLeft') next = (i + TABS.length - 1) % TABS.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = TABS.length - 1;
      if (next >= 0) { e.preventDefault(); switchTab(TABS[next]); $(`ads-tab-${TABS[next]}`)?.focus?.(); }
    });
  }

  // ---- Wire master controls ----
  $('ads-enabled')?.addEventListener('change', () => {
    const cfg = current();
    cfg.enabled = $('ads-enabled').checked;
    commit(cfg);
    trace(`Google Ads engine ${cfg.enabled ? 'enabled' : 'disabled'} (${cfg.preset})`);
  });

  $('ads-preset')?.addEventListener('change', () => {
    const preset = $('ads-preset').value;
    if (preset === 'custom') return;
    const next = applyAdsPreset(preset, current());
    commit(next);
    trace(`Google Ads scenario preset: ${ADS_PRESETS[preset]?.label ?? preset}`);
  });

  $('ads-reset')?.addEventListener('click', () => {
    const enabled = current().enabled;
    commit(defaultAdsConfig({ enabled }));
    trace('Google Ads configuration reset to defaults');
  });

  // ---- Wire SDK & Global tab ----
  const bindSdk = (id, fn) => $(id)?.addEventListener('change', () => { const cfg = current(); fn(cfg, $(id)); commit(cfg, { presetCustom: true }); });
  bindSdk('ads-init-state', (c, node) => { c.sdk.initState = node.value; if (node.value === 'TIMEOUT' && c.sdk.initLatencyMs < 10000) c.sdk.initLatencyMs = 10000; });
  bindSdk('ads-init-latency', (c, node) => { c.sdk.initLatencyMs = Number(node.value); });
  bindSdk('ads-init-desc', (c, node) => { c.sdk.initDescription = node.value; });
  bindSdk('ads-extra-adapter', (c, node) => { c.sdk.extraAdapter = node.checked; });
  bindSdk('ads-extra-adapter-name', (c, node) => { c.sdk.extraAdapterName = node.value; });
  bindSdk('ads-extra-adapter-state', (c, node) => { c.sdk.extraAdapterState = node.value; });
  bindSdk('ads-inspector-err', (c, node) => { c.sdk.adInspectorError = node.value; });
  bindSdk('ads-ad-id', (c, node) => { c.sdk.adId = node.value; });
  bindSdk('ads-limit-tracking', (c, node) => { c.sdk.limitAdTracking = node.checked; });
  bindSdk('ads-global-outcome', (c, node) => { c.defaults.outcome = node.value; });
  $('ads-fill-rate')?.addEventListener('input', () => {
    if ($('ads-fill-rate-out')) $('ads-fill-rate-out').textContent = `${$('ads-fill-rate').value}%`;
  });
  bindSdk('ads-fill-rate', (c, node) => { c.defaults.fillRate = Number(node.value); });
  bindSdk('ads-global-latency', (c, node) => { c.defaults.latencyMs = Number(node.value); });
  bindSdk('ads-auto-impression', (c, node) => { c.defaults.autoImpression = node.checked; });
  bindSdk('ads-emit-paid', (c, node) => { c.defaults.emitPaidEvent = node.checked; });
  bindSdk('ads-paid-micros', (c, node) => { c.defaults.paidMicros = Number(node.value); });
  bindSdk('ads-paid-currency', (c, node) => { c.defaults.paidCurrency = node.value; });
  bindSdk('ads-paid-precision', (c, node) => { c.defaults.paidPrecision = Number(node.value); });
  bindSdk('ads-test-badge', (c, node) => { c.defaults.testBadge = node.checked; });

  // ---- Wire Formats tab ----
  $('ads-format-select')?.addEventListener('change', () => {
    selectedFormat = $('ads-format-select').value;
    renderFormatTab(current());
  });
  const bindFmt = (id, fn) => $(id)?.addEventListener('change', () => {
    const cfg = current();
    fn(cfg.formats[selectedFormat], $(id));
    commit(cfg, { presetCustom: true });
  });
  bindFmt('ads-fmt-outcome', (f, n) => { f.outcome = n.value; });
  bindFmt('ads-fmt-latency', (f, n) => { f.latencyMs = n.value.trim() === '' ? null : Number(n.value); });
  bindFmt('ads-fmt-show', (f, n) => { f.showOutcome = n.value; });
  bindFmt('ads-fmt-countdown', (f, n) => { f.countdownSec = Number(n.value); });
  bindFmt('ads-fmt-reward-amt', (f, n) => { f.rewardAmount = Number(n.value); });
  bindFmt('ads-fmt-reward-type', (f, n) => { f.rewardType = n.value; });
  bindFmt('ads-fmt-early-skip', (f, n) => { f.allowEarlySkip = n.checked; });
  bindFmt('ads-fmt-grant-complete', (f, n) => { f.grantRewardOnComplete = n.checked; });
  bindFmt('ads-fmt-collapsible', (f, n) => { f.collapsible = n.checked; });
  bindFmt('ads-fmt-headline', (f, n) => { f.headline = n.value; });
  bindFmt('ads-fmt-body', (f, n) => { f.body = n.value; });
  bindFmt('ads-fmt-cta', (f, n) => { f.cta = n.value; });
  bindFmt('ads-fmt-advertiser', (f, n) => { f.advertiser = n.value; });
  bindFmt('ads-fmt-color', (f, n) => { f.accentColor = n.value; });
  bindFmt('ads-fmt-store', (f, n) => { f.store = n.value; });
  bindFmt('ads-fmt-price', (f, n) => { f.price = n.value; });
  bindFmt('ads-fmt-rating', (f, n) => { f.starRating = Number(n.value); });
  bindFmt('ads-fmt-aspect', (f, n) => { f.aspectRatio = Number(n.value); });
  bindFmt('ads-fmt-custom-mute', (f, n) => { f.customMute = n.checked; });

  // ---- Wire Rules tab ----
  const openRuleForm = (rule = null) => {
    const form = $('ads-rule-form');
    if (!form) return;
    const r = rule ? sanitizeAdRule(rule) : defaultAdRule();
    editingRuleId = rule?.id ?? null;
    if ($('ads-rule-unit')) $('ads-rule-unit').value = r.adUnitId;
    if ($('ads-rule-format')) $('ads-rule-format').value = r.format;
    if ($('ads-rule-outcome')) $('ads-rule-outcome').value = r.outcome;
    if ($('ads-rule-error-msg')) $('ads-rule-error-msg').value = r.errorMessage;
    if ($('ads-rule-latency')) $('ads-rule-latency').value = r.latencyMs ?? '';
    if ($('ads-rule-show')) $('ads-rule-show').value = r.showOutcome;
    if ($('ads-rule-reward-amt')) $('ads-rule-reward-amt').value = r.rewardAmount ?? '';
    if ($('ads-rule-reward-type')) $('ads-rule-reward-type').value = r.rewardType;
    if ($('ads-rule-paid-micros')) $('ads-rule-paid-micros').value = r.paidMicros ?? '';
    if ($('ads-rule-headline')) $('ads-rule-headline').value = r.headline;
    if ($('ads-rule-cta')) $('ads-rule-cta').value = r.cta;
    if ($('ads-rule-once')) $('ads-rule-once').checked = r.once;
    if ($('ads-rule-err')) { $('ads-rule-err').textContent = ''; $('ads-rule-err').hidden = true; }
    form.hidden = false;
    $('ads-rule-unit')?.focus?.();
  };
  const closeRuleForm = () => {
    editingRuleId = null;
    if ($('ads-rule-form')) $('ads-rule-form').hidden = true;
  };
  $('ads-rule-add')?.addEventListener('click', () => openRuleForm(null));
  $('ads-rule-cancel')?.addEventListener('click', closeRuleForm);
  $('ads-rule-save')?.addEventListener('click', () => {
    const unit = $('ads-rule-unit')?.value?.trim() ?? '';
    if (!unit) {
      if ($('ads-rule-err')) { $('ads-rule-err').textContent = 'Enter an Ad Unit ID or wildcard (e.g. ca-app-pub-3940256099942544/2934735716 or *).'; $('ads-rule-err').hidden = false; }
      return;
    }
    const cfg = current();
    const built = sanitizeAdRule({
      id: editingRuleId ?? undefined,
      enabled: true,
      adUnitId: unit,
      format: $('ads-rule-format')?.value ?? 'any',
      outcome: $('ads-rule-outcome')?.value ?? 'inherit',
      errorMessage: $('ads-rule-error-msg')?.value ?? '',
      latencyMs: $('ads-rule-latency')?.value === '' ? null : Number($('ads-rule-latency')?.value),
      showOutcome: $('ads-rule-show')?.value ?? 'inherit',
      rewardAmount: $('ads-rule-reward-amt')?.value === '' ? null : Number($('ads-rule-reward-amt')?.value),
      rewardType: $('ads-rule-reward-type')?.value ?? '',
      paidMicros: $('ads-rule-paid-micros')?.value === '' ? null : Number($('ads-rule-paid-micros')?.value),
      headline: $('ads-rule-headline')?.value ?? '',
      cta: $('ads-rule-cta')?.value ?? '',
      once: $('ads-rule-once')?.checked === true,
    });
    const idx = editingRuleId ? cfg.rules.findIndex((r) => r.id === editingRuleId) : -1;
    if (idx >= 0) cfg.rules[idx] = built;
    else if (cfg.rules.length < MAX_AD_RULES) cfg.rules.push(built);
    closeRuleForm();
    commit(cfg);
  });

  // ---- Wire Events & Live Trigger controls ----
  const runAction = async (action, extra = {}) => {
    const feedback = $('ads-action-status');
    try {
      const res = await onTrigger?.({ action, ...extra });
      if (res?.state) updateState(res.state);
      if (feedback) {
        feedback.textContent = res?.ok === false ? res.reason : `Triggered: ${action}`;
        feedback.dataset.state = res?.ok === false ? 'error' : 'ok';
      }
    } catch (err) {
      if (feedback) { feedback.textContent = String(err?.message ?? err); feedback.dataset.state = 'error'; }
    }
  };
  for (const [btnId, act] of [
    ['ads-act-click-banner', 'click-banner'],
    ['ads-act-impr-banner', 'impression-banner'],
    ['ads-act-paid-banner', 'paid-banner'],
    ['ads-act-swipe-banner', 'swipe-banner'],
    ['ads-act-grant-reward', 'grant-reward'],
    ['ads-act-click-fs', 'click-fullscreen'],
    ['ads-act-paid-fs', 'paid-fullscreen'],
    ['ads-act-dismiss-fs', 'dismiss-fullscreen'],
    ['ads-act-click-native', 'click-native'],
    ['ads-act-impr-native', 'impression-native'],
    ['ads-act-paid-native', 'paid-native'],
    ['ads-events-clear', 'clear-events'],
  ]) {
    $(btnId)?.addEventListener('click', () => runAction(act));
  }
  $('ads-act-app-event')?.addEventListener('click', () => {
    runAction('app-event', {
      name: $('ads-appevent-name')?.value?.trim() || 'test_event',
      info: $('ads-appevent-info')?.value?.trim() || 'ok',
    });
  });
  $('ads-events-copy')?.addEventListener('click', () => {
    const payload = JSON.stringify(lastRuntimeState ?? {}, null, 2);
    try { globalThis.navigator?.clipboard?.writeText?.(payload); } catch { /* ignore */ }
    if ($('ads-action-status')) $('ads-action-status').textContent = 'Copied Ads state & events JSON.';
  });

  // ---- Render functions ----
  function renderSdkTab(cfg) {
    if ($('ads-init-state')) $('ads-init-state').value = cfg.sdk.initState;
    if ($('ads-init-latency')) $('ads-init-latency').value = String(cfg.sdk.initLatencyMs);
    if ($('ads-init-desc')) $('ads-init-desc').value = cfg.sdk.initDescription;
    if ($('ads-extra-adapter')) $('ads-extra-adapter').checked = cfg.sdk.extraAdapter;
    if ($('ads-extra-adapter-name')) $('ads-extra-adapter-name').value = cfg.sdk.extraAdapterName;
    if ($('ads-extra-adapter-state')) $('ads-extra-adapter-state').value = cfg.sdk.extraAdapterState;
    if ($('ads-inspector-err')) $('ads-inspector-err').value = cfg.sdk.adInspectorError;
    if ($('ads-ad-id')) $('ads-ad-id').value = cfg.sdk.adId;
    if ($('ads-limit-tracking')) $('ads-limit-tracking').checked = cfg.sdk.limitAdTracking;
    if ($('ads-global-outcome')) $('ads-global-outcome').value = cfg.defaults.outcome;
    if ($('ads-fill-rate')) $('ads-fill-rate').value = String(cfg.defaults.fillRate);
    if ($('ads-fill-rate-out')) $('ads-fill-rate-out').textContent = `${cfg.defaults.fillRate}%`;
    if ($('ads-global-latency')) $('ads-global-latency').value = String(cfg.defaults.latencyMs);
    if ($('ads-auto-impression')) $('ads-auto-impression').checked = cfg.defaults.autoImpression;
    if ($('ads-emit-paid')) $('ads-emit-paid').checked = cfg.defaults.emitPaidEvent;
    if ($('ads-paid-micros')) $('ads-paid-micros').value = String(cfg.defaults.paidMicros);
    if ($('ads-paid-currency')) $('ads-paid-currency').value = cfg.defaults.paidCurrency;
    if ($('ads-paid-precision')) $('ads-paid-precision').value = String(cfg.defaults.paidPrecision);
    if ($('ads-test-badge')) $('ads-test-badge').checked = cfg.defaults.testBadge;
    const rc = lastRuntimeState?.requestConfig;
    if ($('ads-req-config-note')) {
      $('ads-req-config-note').textContent = rc
        ? `GADRequestConfiguration: volume=${rc.appVolume}, muted=${rc.appMuted}, rating=${rc.maxAdContentRating ?? 'unset'}, childDirected=${rc.tagForChildDirectedTreatment}, underAge=${rc.tagForUnderAgeOfConsent}, testDevices=${rc.testDeviceIds?.length ?? 0}`
        : 'GADRequestConfiguration: open an iOS app using GoogleMobileAds to inspect runtime settings.';
    }
  }

  function renderFormatTab(cfg) {
    const f = cfg.formats[selectedFormat] ?? cfg.formats.banner;
    const isFS = ['interstitial', 'rewarded', 'rewardedInterstitial', 'appOpen'].includes(selectedFormat);
    const isRew = ['rewarded', 'rewardedInterstitial'].includes(selectedFormat);
    const isBan = selectedFormat === 'banner';
    const isNat = selectedFormat === 'native';

    if ($('ads-format-select')) $('ads-format-select').value = selectedFormat;
    if ($('ads-fmt-outcome')) $('ads-fmt-outcome').value = f.outcome;
    if ($('ads-fmt-latency')) $('ads-fmt-latency').value = f.latencyMs === null ? '' : String(f.latencyMs);
    if ($('ads-fmt-fs-box')) $('ads-fmt-fs-box').hidden = !isFS;
    if ($('ads-fmt-reward-box')) $('ads-fmt-reward-box').hidden = !isRew;
    if ($('ads-fmt-banner-box')) $('ads-fmt-banner-box').hidden = !isBan;
    if ($('ads-fmt-native-box')) $('ads-fmt-native-box').hidden = !isNat;

    if (isFS) {
      if ($('ads-fmt-show')) $('ads-fmt-show').value = f.showOutcome ?? 'ok';
      if ($('ads-fmt-countdown')) $('ads-fmt-countdown').value = String(f.countdownSec ?? 2);
    }
    if (isRew) {
      if ($('ads-fmt-reward-amt')) $('ads-fmt-reward-amt').value = String(f.rewardAmount ?? 10);
      if ($('ads-fmt-reward-type')) $('ads-fmt-reward-type').value = f.rewardType ?? 'coins';
      if ($('ads-fmt-early-skip')) $('ads-fmt-early-skip').checked = f.allowEarlySkip !== false;
      if ($('ads-fmt-grant-complete')) $('ads-fmt-grant-complete').checked = f.grantRewardOnComplete !== false;
    }
    if (isBan && $('ads-fmt-collapsible')) $('ads-fmt-collapsible').checked = f.collapsible === true;
    if (isNat) {
      if ($('ads-fmt-store')) $('ads-fmt-store').value = f.store ?? 'App Store';
      if ($('ads-fmt-price')) $('ads-fmt-price').value = f.price ?? 'FREE';
      if ($('ads-fmt-rating')) $('ads-fmt-rating').value = String(f.starRating ?? 4.5);
      if ($('ads-fmt-aspect')) $('ads-fmt-aspect').value = String(f.aspectRatio ?? 1.78);
      if ($('ads-fmt-custom-mute')) $('ads-fmt-custom-mute').checked = f.customMute !== false;
    }
    if ($('ads-fmt-headline')) $('ads-fmt-headline').value = f.headline ?? '';
    if ($('ads-fmt-body')) $('ads-fmt-body').value = f.body ?? '';
    if ($('ads-fmt-cta')) $('ads-fmt-cta').value = f.cta ?? '';
    if ($('ads-fmt-advertiser')) $('ads-fmt-advertiser').value = f.advertiser ?? '';
    if ($('ads-fmt-color')) $('ads-fmt-color').value = f.accentColor ?? '#1a73e8';
  }

  function renderRulesTab(cfg) {
    const unitsBox = $('ads-detected-units');
    if (unitsBox) {
      unitsBox.textContent = '';
      const units = lastRuntimeState?.detectedUnits ?? [];
      unitsBox.hidden = units.length === 0;
      for (const u of units) {
        const chip = el(doc, 'button', 'cp-button ads-unit-chip', `+ ${AD_FORMAT_LABELS[u.format] ?? u.format}: ${u.adUnitId.split('/').pop()}`);
        chip.type = 'button';
        chip.title = `Add rule for ${u.adUnitId} (${u.fills}/${u.loads} filled)`;
        chip.addEventListener('click', () => openRuleForm({ adUnitId: u.adUnitId, format: u.format }));
        unitsBox.append(chip);
      }
    }
    const list = $('ads-rules-list');
    if (!list) return;
    list.textContent = '';
    list.hidden = cfg.rules.length === 0;
    if ($('ads-rules-empty')) $('ads-rules-empty').hidden = cfg.rules.length > 0;
    for (const rule of cfg.rules) {
      const li = el(doc, 'li', 'lr-row ads-rule-row');
      const row = el(doc, 'div', 'ads-rule-head');
      const toggle = doc.createElement('input');
      toggle.type = 'checkbox';
      toggle.checked = rule.enabled;
      toggle.title = 'Enable or disable rule';
      toggle.addEventListener('change', () => {
        const next = current();
        const item = next.rules.find((x) => x.id === rule.id);
        if (item) item.enabled = toggle.checked;
        commit(next);
      });
      const label = el(doc, 'span', 'ads-rule-unit', rule.adUnitId || '*');
      const meta = [];
      if (rule.format !== 'any') meta.push(AD_FORMAT_LABELS[rule.format] ?? rule.format);
      if (rule.outcome !== 'inherit') meta.push(rule.outcome === 'fill' ? 'Fill' : `Err ${rule.outcome}`);
      if (rule.showOutcome !== 'inherit') meta.push(`show:${rule.showOutcome}`);
      if (rule.latencyMs !== null) meta.push(`${rule.latencyMs}ms`);
      if (rule.once) meta.push('once');
      const tags = el(doc, 'span', 'ads-rule-meta', meta.join(' · ') || 'inherit');
      const editBtn = el(doc, 'button', 'cp-button', 'Edit');
      editBtn.type = 'button';
      editBtn.addEventListener('click', () => openRuleForm(rule));
      const delBtn = el(doc, 'button', 'cp-button', '×');
      delBtn.type = 'button';
      delBtn.title = 'Delete rule';
      delBtn.addEventListener('click', () => {
        const next = current();
        next.rules = next.rules.filter((x) => x.id !== rule.id);
        commit(next);
      });
      row.append(toggle, label, tags, editBtn, delBtn);
      li.append(row);
      list.append(li);
    }
  }

  function renderEventsTab() {
    const st = lastRuntimeState;
    const c = st?.counters ?? { loads: 0, fills: 0, failures: 0, impressions: 0, clicks: 0, rewards: 0, paidEvents: 0, paidTotalMicros: 0 };
    if ($('ads-counters')) {
      $('ads-counters').textContent = `Loads ${c.loads} · Fills ${c.fills} · Fails ${c.failures} · Impr ${c.impressions} · Clicks ${c.clicks} · Rewards ${c.rewards} · Paid ${c.paidTotalMicros}μ`;
    }
    const active = st?.activeAds ?? {};
    const on = !!(st?.enabled && st?.sdkDetected);
    const setDis = (id, disabled) => { if ($(id)) $(id).disabled = disabled; };
    setDis('ads-act-click-banner', !(on && active.banner));
    setDis('ads-act-impr-banner', !(on && active.banner));
    setDis('ads-act-paid-banner', !(on && active.banner));
    setDis('ads-act-swipe-banner', !(on && active.banner));
    setDis('ads-act-grant-reward', !(on && active.fullscreen?.isRewarded && !active.fullscreen?.rewardGranted));
    setDis('ads-act-click-fs', !(on && active.fullscreen));
    setDis('ads-act-paid-fs', !(on && (active.fullscreen || active.loadedInterstitial || active.loadedRewarded || active.loadedAppOpen)));
    setDis('ads-act-dismiss-fs', !(on && active.fullscreen));
    setDis('ads-act-click-native', !(on && active.native));
    setDis('ads-act-impr-native', !(on && active.native));
    setDis('ads-act-paid-native', !(on && active.native));
    setDis('ads-act-app-event', !on);

    const list = $('ads-events-list');
    if (!list) return;
    list.textContent = '';
    const events = [...(st?.events ?? [])].reverse().slice(0, 60);
    if ($('ads-events-empty')) $('ads-events-empty').hidden = events.length > 0;
    list.hidden = events.length === 0;
    for (const ev of events) {
      const li = el(doc, 'li', `ads-ev ads-ev-${ev.kind}`);
      const head = el(doc, 'span', 'ads-ev-kind', `${ev.kind}${ev.format ? ` · ${ev.format}` : ''}`);
      const body = el(doc, 'span', 'ads-ev-detail', [ev.adUnitId?.split('/').pop(), ev.detail].filter(Boolean).join(' — '));
      const at = el(doc, 'span', 'ads-ev-time', `${ev.atMs ?? 0}ms`);
      li.append(head, body, at);
      list.append(li);
    }
  }

  function render() {
    const cfg = current();
    if ($('ads-enabled')) $('ads-enabled').checked = cfg.enabled;
    if ($('ads-preset')) $('ads-preset').value = cfg.preset;
    if ($('ads-summary')) $('ads-summary').textContent = adsBadgeSummary(cfg, lastRuntimeState);
    if ($('ads-preset-desc')) {
      $('ads-preset-desc').textContent = ADS_PRESETS[cfg.preset]?.description ?? 'Custom Google Mobile Ads scenario settings.';
    }
    if ($('ads-status')) {
      const st = lastRuntimeState;
      if (!st) $('ads-status').textContent = cfg.enabled ? 'Google Ads test engine armed: activates automatically for any iOS app linking GoogleMobileAds.' : 'Off: GoogleMobileAds SDK runs unmodified.';
      else if (!st.sdkDetected) $('ads-status').textContent = 'Current app does not include GoogleMobileAds classes (idle, zero overhead).';
      else if (!cfg.enabled) $('ads-status').textContent = `GoogleMobileAds SDK detected (App ID: ${st.appId ?? 'none'}) — engine is OFF (SDK runs unmodified).`;
      else $('ads-status').textContent = `Active · App ID: ${st.appId ?? 'none'} · Init: ${st.initialized ? (st.initStatus?.state ?? 'READY') : 'pending'} · ${st.counters.fills}/${st.counters.loads} filled`;
    }
    if ($('ads-controls-body')) $('ads-controls-body').classList.toggle('ads-disabled', !cfg.enabled);
    renderSdkTab(cfg);
    renderFormatTab(cfg);
    renderRulesTab(cfg);
    renderEventsTab();
  }

  function updateState(state) {
    lastRuntimeState = state ?? null;
    render();
  }

  switchTab('sdk');
  render();
  return { render, updateState, switchTab };
}
