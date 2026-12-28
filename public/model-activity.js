const root = import.meta.url.startsWith('blob:') ? location.origin : import.meta.url;
const { operatorModule, journalRequest, session, readDraft, writeDraft } = await import(new URL('./session.js', root));
const { preparationStory } = await operatorModule('preparation-story.js');

// Costs are often a fraction of a cent. Keep metered zero and unknown distinct.
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 6 });
export function money(amount) {
  if (amount === null) return 'Unknown';
  return amount > 0 && amount < 0.000001 ? '<$0.000001' : dollars.format(amount);
}
export function actionSpend(action) {
  if (action.callCount > 0 && action.unpriced === action.callCount) return 'Unknown';
  return money(action.knownUsd) + (action.unpriced ? ' + unknown' : '');
}
function elapsed(row) {
  return row.finishedAt === null ? null : Date.parse(row.finishedAt) - Date.parse(row.startedAt);
}
const milliseconds = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
function duration(ms) {
  if (ms == null) return '—';
  if (ms > 0 && ms < 0.01) return '<0.01 ms';
  if (ms < 1000) return milliseconds.format(ms) + ' ms';
  if (ms < 60_000) return Number((ms / 1000).toFixed(2)) + ' s';
  return Math.floor(ms / 60_000) + 'm ' + Math.floor(ms % 60_000 / 1000) + 's';
}
const zoneKey = 'model-activity.timeZone';

function setupTimeZone(select) {
  const device = Intl.DateTimeFormat().resolvedOptions().timeZone ?? 'UTC';
  const supported = Intl.supportedValuesOf?.('timeZone') ?? [];
  const zones = new Set(['UTC', device, ...supported]);
  for (const zone of zones) {
    const label = zone === device ? zone + ' (this device)' : zone;
    select.append(new Option(label, zone));
  }
  try {
    const saved = session ? readDraft(zoneKey) : localStorage.getItem(zoneKey);
    if (zones.has(saved)) select.value = saved;
  } catch {
    // Storage may be blocked. UTC is the first option.
  }
}

export function activityClock(timeZone) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone, month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
}

function timestamp(iso, className) {
  const time = node('time', undefined, className);
  time.dateTime = iso;
  return time;
}

function count(value) { return value === null ? 'Unknown' : value.toLocaleString(); }
function outcome(row) { return row.outcome ?? (row.finishedAt ? 'Finished' : 'No finish recorded'); }
function identity(row) { return [row.provider, row.model].filter(Boolean).join(' · ') || 'Model unknown'; }

export function traceLayout(action, spans) {
  const origin = Date.parse(action.startedAt);
  const entries = spans.filter(span => span.id !== action.id).map(row => ({
    row, start: Date.parse(row.startedAt) - origin, duration: elapsed(row), kind: row.kind,
  }));
  if (action.phase === 'foreground' && action.finishedAt !== null) {
    entries.push({ row: action, kind: 'reply', start: elapsed(action), duration: 0 });
  }
  entries.sort((a, b) => a.start - b.start);
  const positioned = new Map(entries.filter(item => item.kind !== 'reply').map(item => [item.row.id, item]));
  entries.forEach((item, i) => { item.ordinal = i + 1; });
  for (const item of entries) {
    const parent = positioned.get(item.row.parentId);
    item.parent = parent?.ordinal ?? null;
    let ancestor = parent;
    let depth = 0;
    // Preserve true parent references even when several steps start in the same millisecond.
    while (ancestor && depth < 3) {
      depth++;
      ancestor = positioned.get(ancestor.row.parentId);
    }
    item.depth = depth;
    item.retry = item.kind === 'model' && (item.row.dependsOn ?? []).some(id => {
      const previous = positioned.get(id)?.row;
      return previous?.kind === 'model' && previous.parentId === item.row.parentId
        && (previous.outcome === 'error' || /^HTTP [45]\d\d$/.test(previous.outcome));
    });
    item.dependencies = (item.row.dependsOn ?? []).map(id => {
      const dependency = positioned.get(id);
      return dependency ? '#' + dependency.ordinal + ' ' + dependency.row.label : id;
    });
  }
  const throughMs = entries.reduce((end, item) => Math.max(end, item.start + (item.duration ?? 0)), elapsed(action) ?? 0);
  return { entries, throughMs };
}

export function traceStatus({ action, spans, preparation, typedRecallShadow: shadow }, throughMs) {
  const time = duration(throughMs);
  const latest = time + ' through latest recorded event';
  const rows = [action, ...spans];
  if (rows.some(row => row.outcome === 'interrupted') || shadow?.interrupted) return 'Interrupted · ' + latest;

  // A reply or a scheduled batch can close before its jobs even start.
  const cards = preparation?.cards ?? [];
  if (rows.some(row => !row.finishedAt) || cards.some(card => card.result === 'incomplete')
      || (shadow && (!shadow.binary || !shadow.fourWay))) return 'Under way · ' + latest;

  // A failed attempt can be retried. Use the action and the Journal's
  // final decisions, not individual provider errors or rejected drafts.
  if (['error', 'Failed', 'unavailable', 'Feedback unavailable'].includes(action.outcome)
      || preparation?.failure != null) return 'Failed after ' + time;
  if (cards.some(card => card.result === 'failed' || card.result === 'deferred')) {
    const result = cards.some(card => card.result === 'ready') ? 'Some cards failed' : 'Card preparation failed';
    return result + ' · ' + time + ' total';
  }
  // Null means the selection record is missing. Undefined is an ordinary trace.
  if (preparation === null || preparation?.legacyComparison || preparation?.single
      || cards.some(card => card.result === 'unknown')) return 'Result unknown · ' + latest;
  if (cards.some(card => card.result === 'invalidated')) return 'Finished with skipped cards · ' + time + ' total';
  return 'Finished in ' + time;
}

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}
function note(cell, text) { if (text) cell.append(node('small', text)); }
function noteProvider(cell, call) {
  if (call.upstreamProvider) note(cell, 'Upstream provider · ' + call.upstreamProvider);
  const timing = Object.entries(call.providerTiming ?? {});
  if (timing.length) {
    note(cell, 'Provider-reported timing · ' + timing.map(([label, ms]) => label + ' ' + duration(ms)).join(' · '));
  }
}

const decisionOutcomes = {
  accepted: 'Accepted', 'below-threshold': 'Below threshold', no: 'No', 'none-fits': 'None fits', error: 'Error',
};
const growthOutcomes = {
  linked: 'Linked to a sense', added: 'Added a sense', occurrence: 'Kept with the passage',
};
function comparisonNote(comparison) {
  if (!comparison) return;
  const { category, probability, contextModel } = comparison;
  return [category, contextModel, probability == null ? null : 'probability ' + probability].filter(Boolean).join(' · ');
}
function receiptLink(label, decisionId) {
  const link = node('a', label);
  link.href = (session ? '/?operator=dictionary#' : '/operator/dictionary?') + new URLSearchParams({ view: 'changes', q: decisionId });
  return link;
}
function lookupComparison(comparison, recheckId) {
  const detail = node('div', undefined, 'lookup-comparison');
  detail.append(node('h4', 'Reader decision comparison'), node('p', comparison.category));
  const fields = node('dl', undefined, 'lookup-comparison-fields');
  for (const [label, value] of [
    ['Policy version', comparison.policyVersion],
    ['Question', comparison.questionType === 'singleton' ? 'Single card' : 'Sense menu'],
    ['Decision outcome', decisionOutcomes[comparison.outcome] ?? comparison.outcome],
    ['Selected sense ID', comparison.selectedSenseId],
    ['Winning probability', comparison.probability],
    ['Threshold', comparison.threshold],
    ['Context model', comparison.contextModel],
    ['Growth outcome', growthOutcomes[comparison.growth]],
    ['Linked sense ID', comparison.linkedSenseId],
  ]) {
    const pair = node('div');
    pair.append(node('dt', label), node('dd', value ?? '—'));
    fields.append(pair);
  }
  detail.append(fields);
  if (recheckId) detail.append(receiptLink('View recheck and growth receipt', recheckId));
  return detail;
}

const lookupStages = [
  ['dictionaryMs', 'Dictionary'],
  ['catalogMs', 'Catalog load'],
  ['decisionSaveMs', 'Decision save wait'],
  ['decisionMs', 'Decision model'],
  ['selectorMs', 'Selector (historical)'],
  ['contextSaveMs', 'Context save wait'],
  ['contextMs', 'Context model'],
  ['modelMs', 'Model call sum'],
  ['serverMs', 'Server reply'],
  ['clientMs', 'Gesture to answer'],
];
function rowHeading(row, label) {
  const heading = node('th', label);
  heading.scope = 'row';
  row.append(heading);
}
function lookupTimings(values) {
  const timings = node('dl', undefined, 'lookup-timings');
  for (const [key, label] of lookupStages) {
    if (key === 'selectorMs' && values[key] == null) continue;
    const pair = node('div');
    pair.append(node('dt', label), node('dd', duration(values[key])));
    timings.append(pair);
  }
  return timings;
}
function lookupGesture({ target, lexMatch, localReason }) {
  const list = node('dl', undefined, 'lookup-gesture');
  function field(label, text, detail) {
    const pair = node('div');
    const value = node('dd');
    value.append(node('span', text, 'lookup-text'));
    note(value, detail);
    pair.append(node('dt', label), value);
    list.append(pair);
  }
  function offsets(start, end) {
    if (target.source) {
      const source = target.source;
      const label = source.kind === 'practice' ? 'Practice · ' + source.part : source.kind === 'chat' ? 'Talk' : 'Tutor';
      return label + ' · UTF-16 [' + start + ', ' + end + ')';
    }
    return target.blockId === target.endBlockId
      ? 'Block ' + target.blockId + ' · UTF-16 [' + start + ', ' + end + ')'
      : 'UTF-16 from ' + target.blockId + ' at ' + start + ' to ' + target.endBlockId + ' at ' + end + ' (exclusive)';
  }
  const selection = target.kind === 'selection';
  field(selection ? 'Selected text' : 'Tapped character', target.text, offsets(target.start, target.end));
  if (lexMatch) {
    field('Lex match', lexMatch.form, offsets(lexMatch.start, lexMatch.end) + ' · ' +
      (selection ? 'Exact selection' : 'Forward and backward matches agreed'));
  } else {
    const reason = localReason === 'competing-boundaries' ? 'Forward and backward matches disagreed'
      : selection ? 'Exact selection had no lex entry' : localReason === 'non-han-tap' ? 'Non-Han tap' : 'No lex entry';
    field('Lex match', 'No match', reason);
  }
  if (target.source) {
    const { before, focus, after, truncated } = target.context;
    const source = target.source;
    const label = source.kind === 'practice' ? 'Card text' : 'Message text';
    const detail = source.kind === 'practice' ? 'Card · ' + source.cardId : 'Message · ' + source.messageId;
    field(truncated ? label + ' (excerpt)' : label, before + focus + after,
      source.kind === 'chat' ? 'Thread · ' + source.threadId + ' · ' + detail : detail);
  }
  return list;
}
function lookupCallInputs({ options, context, presentation }) {
  const inputs = node('div', undefined, 'lookup-call-inputs');
  if (options?.length) {
    inputs.append(node('strong', 'Sense options'));
    const list = node('ul');
    for (const option of options) {
      const item = node('li');
      item.append(node('strong', option.id), ' · ' + option.label);
      if (option.candidate) item.append(' · ' + option.candidate);
      if (option.senseId) note(item, 'Sense ID · ' + option.senseId);
      list.append(item);
    }
    inputs.append(list);
  }
  const detail = node('details');
  const passage = node('p', undefined, 'lookup-text');
  const marker = presentation?.format === 'inline' ? '**' : '';
  passage.append(context.before + marker, node('mark', context.focus), marker + context.after);
  const summary = context.truncated ? 'Context sent (excerpt)' : 'Context sent';
  detail.append(node('summary', presentation ? `${summary} · ${presentation.window} / ${presentation.format}` : summary), passage);
  if (context.suggestedSpan) note(detail, 'Suggested span · ' + context.suggestedSpan);
  inputs.append(detail);
  return inputs;
}
function traceButton(label, actionId, target, targetId) {
  target.id = targetId;
  target.hidden = true;
  const button = node('button', label, 'pick');
  button.type = 'button';
  button.dataset.action = actionId;
  button.setAttribute('aria-controls', targetId);
  button.setAttribute('aria-expanded', 'false');
  return button;
}

const recallJudgments = {
  valid_alternative: 'Valid alternative',
  ambiguous_cue: 'Ambiguous cue',
  'valid_alternative + ambiguous_cue': 'Valid alternative and ambiguous cue',
  none: 'No annotation',
  tutor_unavailable: 'Tutor unavailable',
};
const binaryBands = { below70: '< 0.70', '70to80': '0.70–<0.80', '80to85': '0.80–<0.85', '85to90': '0.85–<0.90', atLeast90: '≥ 0.90' };
const fourWayLabels = { fits: 'Fits', typo: 'Likely typo', cue_mismatch: 'Cue mismatch', miss: 'Other miss' };

function shadowFields(values, className = 'shadow-fields') {
  const fields = node('dl', undefined, className);
  for (const [label, value] of values) {
    const pair = node('div');
    pair.append(node('dt', label), node('dd', value ?? '—'));
    fields.append(pair);
  }
  return fields;
}

function shadowMatrix(title, columns, groups, key, judgments) {
  const table = node('table', undefined, 'shadow-matrix');
  table.setAttribute('role', 'table');
  table.append(node('caption', title));
  const head = node('thead');
  const body = node('tbody');
  head.setAttribute('role', 'rowgroup');
  body.setAttribute('role', 'rowgroup');
  const headers = node('tr');
  headers.setAttribute('role', 'row');
  for (const label of ['Tutor judgment', ...Object.values(columns)]) {
    const heading = node('th', label);
    heading.scope = 'col';
    headers.append(heading);
  }
  head.append(headers);
  for (const [judgment, label] of judgments) {
    const row = node('tr');
    row.setAttribute('role', 'row');
    rowHeading(row, label);
    const relevant = groups.filter(group => group.judgment === judgment);
    for (const [value, column] of Object.entries(columns)) {
      const group = relevant.find(entry => entry[key] === value);
      const cell = node('td', count(group?.count ?? 0));
      cell.dataset.label = column;
      row.append(cell);
    }
    body.append(row);
  }
  table.append(head, body);
  return table;
}

function shadowUsage(title, stats) {
  const summary = node('div');
  const errors = count(stats.errors) + (stats.errors === 1 ? ' error' : ' errors');
  summary.append(node('h4', title), node('p', `${count(stats.calls)} completed · ${errors} · `
    + `${count(stats.pending)} pending · ${count(stats.interrupted)} interrupted`));
  const { latency } = stats;
  summary.append(node('p', 'Median ' + duration(latency.median) + ' · p90 ' + duration(latency.p90)
    + ' · ' + count(latency.count) + (latency.count === 1 ? ' sample' : ' samples'), 'context'));
  summary.append(node('p', 'Spend ' + actionSpend({ callCount: stats.calls, knownUsd: stats.knownUsd, unpriced: stats.unpriced }), 'context'));
  return summary;
}

export function recallShadowVersion(group) {
  const section = node('section', undefined, 'shadow-version');
  const threshold = group.threshold.toFixed(2);
  const recallDisagreements = {
    highWithoutEndorsement: [`P(yes) ≥ ${threshold} without valid_alternative`, 'High-probability answer'],
    endorsedBelowThreshold: [`valid_alternative with P(yes) < ${threshold}`, `Endorsed answer below ${threshold}`],
  };
  const title = 'Version ' + group.version;
  section.setAttribute('aria-label', title);
  section.append(node('h3', title), node('p', count(group.answers) + (group.answers === 1 ? ' answer' : ' answers'), 'context'));
  const usage = node('div', undefined, 'shadow-columns');
  usage.append(shadowUsage('Binary calls', group.binary), shadowUsage('Four-way calls', group.fourWay));
  section.append(usage, shadowFields(Object.entries(recallDisagreements).map(([key, [label]]) => [label, count(group[key])]), 'shadow-counts'));
  const matrices = node('div', undefined, 'shadow-columns');
  const observed = new Set([...group.probabilityBands, ...group.topLabels].map(row => row.judgment));
  const judgments = Object.entries(recallJudgments).filter(([judgment]) => observed.has(judgment));
  if (judgments.length) {
    matrices.append(shadowMatrix('Binary P(yes)', binaryBands, group.probabilityBands, 'band', judgments),
      shadowMatrix('Four-way top label', fourWayLabels, group.topLabels, 'label', judgments));
    section.append(matrices);
  }

  if (group.examples.length) {
    const details = node('details', undefined, 'shadow-examples');
    const examples = node('ul');
    const seen = {};
    for (const example of group.examples) {
      const item = node('li');
      const target = node('div');
      seen[example.kind] = (seen[example.kind] ?? 0) + 1;
      const label = recallDisagreements[example.kind][1] + ' ' + seen[example.kind];
      const trace = traceButton(label, example.actionId, target, ['shadow-trace', group.version, example.answerId].join('-'));
      item.append(trace, target);
      examples.append(item);
    }
    details.append(node('summary', 'Disagreement examples'), examples);
    section.append(details);
  }
  return section;
}

function shadowCall(title, call, labels, interrupted) {
  const detail = node('div');
  detail.append(node('h4', title));
  if (!call) {
    detail.append(node('p', interrupted ? 'Interrupted' : 'Pending'));
    return detail;
  }
  const values = [
    ['Requested model', call.model],
    ['Served model', call.servedModel],
    ['Save wait', duration(call.saveMs)],
    ['Model time', duration(call.elapsedMs)],
  ];
  if (call.error) values.push(['Error', call.error]);
  else {
    values.push(['Selected', labels[call.selectedId] ?? call.selectedId]);
    for (const [id, probability] of Object.entries(call.probabilities)) {
      values.push(['P(' + (labels[id] ?? id).toLowerCase() + ')', String(probability)]);
    }
  }
  detail.append(shadowFields(values));
  return detail;
}

export function recallShadowAnswer(shadow) {
  const detail = node('section', undefined, 'shadow-answer');
  detail.setAttribute('aria-label', 'Typed recall shadow');
  detail.append(node('h3', 'Typed recall shadow'), shadowFields([
    ['Version', shadow.version], ['Answer ID', shadow.answerId], ['Tutor judgment', recallJudgments[shadow.judgment]],
  ]), shadowFields([['Cue', shadow.cue], ['Submission', shadow.submission], ['Reference', shadow.reference]], 'shadow-inputs shadow-fields'));
  const calls = node('div', undefined, 'shadow-columns');
  calls.append(shadowCall('Binary', shadow.binary, { yes: 'Yes', no: 'No' }, shadow.interrupted),
    shadowCall('Four-way', shadow.fourWay, fourWayLabels, shadow.interrupted));
  detail.append(calls);
  return detail;
}

function slowLookup(lookup) {
  const item = node('li', undefined, 'lookup-result');
  item.append(node('strong', lookup.route), timestamp(lookup.startedAt));
  note(item, comparisonNote(lookup.comparison));
  item.append(lookupTimings(lookup.timings));
  if (lookup.calls.length) {
    const calls = node('ul', undefined, 'lookup-calls');
    for (const call of lookup.calls) {
      const model = node('li');
      const stage = { decision: 'Decision', selector: 'Selector', context: 'Context' }[call.stage];
      const details = [stage, identity(call)];
      if (call.inputTokens != null) details.push(count(call.inputTokens) + ' input tokens');
      if (call.outputTokens != null) details.push(count(call.outputTokens) + ' output tokens');
      model.textContent = details.join(' · ');
      noteProvider(model, call);
      calls.append(model);
    }
    item.append(calls);
  }
  const target = node('div');
  const trace = traceButton('View action trace', lookup.actionId, target, 'lookup-trace-' + lookup.actionId);
  trace.dataset.route = lookup.route;
  item.append(trace, target);
  return item;
}

const sorts = {
  latest: 'Newest first', spend: 'Highest known spend', duration: 'Longest recorded time', calls: 'Most model calls',
};
export function sortRows(rows, sort, actions) {
  const value = (row) => {
    if (sort === 'calls') return row.callCount;
    if (sort === 'duration') return elapsed(row) ?? -Infinity;
    if (sort === 'spend') {
      if (!actions) return row.costUsd ?? -Infinity;
      return row.callCount > 0 && row.unpriced === row.callCount ? -Infinity : row.knownUsd;
    }
    return Date.parse(row.latestAt ?? row.startedAt);
  };
  return [...rows].sort((a, b) => value(b) - value(a) || (b.latestAt ?? b.startedAt).localeCompare(a.latestAt ?? a.startedAt));
}

// Only the open item owns a request. Closing also invalidates a response already in flight.
export function createTraceDisclosure(showTrace) {
  let active;
  function close(container) {
    if (!active || (container && !container.contains(active.button))) return;
    active.request.abort();
    active.button.setAttribute('aria-expanded', 'false');
    active.target.hidden = true;
    active.content.replaceChildren();
    active = null;
  }
  function toggle(button, target) {
    const collapse = active?.button === button;
    close();
    button.focus();
    if (collapse) return;
    const content = target.cells?.[0] ?? target;
    const request = new AbortController();
    active = { button, target, content, request };
    button.setAttribute('aria-expanded', 'true');
    target.hidden = false;
    return showTrace(button, content, request.signal);
  }
  return { toggle, close };
}

function startPage() {
  const byId = id => document.getElementById(id);
  let data, view = 'actions', visible = 12;
  let periodRequest;
  const disclosure = createTraceDisclosure(showTrace);
  const order = { actions: 'latest', calls: 'latest' };
  const switches = document.querySelectorAll('button[data-view]');

  const zone = byId('time-zone');
  setupTimeZone(zone);
  let clock = activityClock(zone.value);

  // Reformat in place so open traces and the current ledger page survive a change.
  function paintTimes(root) {
    const heading = 'Start (' + zone.value + ')';
    const header = root.querySelector('#start-heading');
    if (header) header.textContent = heading;
    for (const time of root.querySelectorAll('time')) {
      const formatted = clock.format(new Date(time.dateTime));
      if (time.classList.contains('ledger-start')) {
        time.parentElement.dataset.label = heading;
        time.textContent = formatted;
      } else {
        time.textContent = formatted + ' ' + zone.value;
      }
    }
    for (const button of root.querySelectorAll('button[data-route]')) {
      const started = button.parentElement.querySelector('time');
      button.setAttribute('aria-label', 'View action trace for ' + button.dataset.route + ', ' + started.textContent);
    }
  }

  zone.addEventListener('change', () => {
    clock = activityClock(zone.value);
    paintTimes(byId('activity-data'));
    try {
      if (session) writeDraft(zoneKey, zone.value);
      else localStorage.setItem(zoneKey, zone.value);
    } catch {
      // The selection still works for this visit.
    }
  });

  function paintSummary(hours) {
    const summary = data.summary;
    byId('since').replaceChildren('Started since ', timestamp(data.since));
    paintTimes(byId('since'));
    byId('action-count').textContent = count(summary.actions);
    byId('call-count').textContent = count(summary.calls);
    const hourly = (summary.calls / hours).toLocaleString(undefined, { maximumFractionDigits: 3 });
    byId('rate').textContent = hourly + ' calls/hour on average';
    byId('spend').textContent = summary.calls > 0 && summary.calls === summary.unpriced ? 'Unknown' : money(summary.knownUsd);
    byId('coverage').textContent = count(summary.unpriced) + ' unpriced';
    byId('background').textContent = count(summary.backgroundCalls);
    const groups = data.behaviors;
    byId('behavior-summary').hidden = !groups.length;
    const list = byId('behavior-list');
    list.replaceChildren();
    for (const group of groups) {
      const item = node('li');
      const average = (group.calls / group.actions).toLocaleString(undefined, { maximumFractionDigits: 2 });
      const spend = actionSpend({ callCount: group.calls, knownUsd: group.knownUsd, unpriced: group.unpriced });
      item.append(node('strong', group.label), node('span', count(group.actions) + (group.actions === 1 ? ' action · ' : ' actions · ')
        + count(group.calls) + (group.calls === 1 ? ' call · ' : ' calls · ') + average + ' calls/action · ' + spend));
      list.append(item);
    }
  }

  function paintReaderComparisons() {
    const groups = data.readerComparisons ?? [];
    byId('reader-comparisons-empty').hidden = groups.length > 0;
    byId('reader-comparisons-data').hidden = groups.length === 0;

    const table = byId('reader-comparison-groups');
    const labels = Array.from(table.tHead.rows[0].cells, cell => cell.textContent);
    const body = table.tBodies[0];
    body.replaceChildren();
    const matches = byId('reader-matches-list');
    matches.replaceChildren();
    let matchedCount = 0;
    for (const group of groups) {
      const row = body.insertRow();
      row.setAttribute('role', 'row');
      const values = [
        'Version ' + group.policyVersion,
        decisionOutcomes[group.outcome] ?? group.outcome,
        group.contextModel ?? '—',
        group.category,
        count(group.count),
      ];
      values.forEach((value, index) => {
        const cell = row.insertCell();
        cell.textContent = value;
        cell.dataset.label = labels[index];
      });

      if (group.matchedProbabilities.length) {
        matchedCount += group.count;
        const scores = node('li');
        scores.append(node('strong', 'Policy version ' + group.policyVersion + ' · ' + group.contextModel),
          ' · ' + count(group.count) + ' matched · ' + group.matchedProbabilities.join(', '));
        matches.append(scores);
      }
    }
    matches.hidden = matchedCount === 0;
    byId('reader-matches-summary').textContent = matchedCount === 0
      ? 'No below-threshold decisions matched the exact sense linked by catalog growth in this period.'
      : count(matchedCount) + (matchedCount === 1 ? ' decision matched' : ' decisions matched')
        + ' the exact sense linked by catalog growth. Winning probabilities are listed below.';
  }

  function paintRecallShadow() {
    const groups = data.typedRecallShadow ?? [];
    byId('recall-shadow-empty').hidden = groups.length > 0;
    byId('recall-shadow-data').hidden = groups.length === 0;
    byId('recall-shadow-versions').replaceChildren(...groups.map(recallShadowVersion));
  }

  function paintLookupStages() {
    const latency = data.lookupLatency;
    const selected = latency.routes.find(route => route.route === byId('lookup-route').value);
    const stages = selected?.stages ?? latency.stages;
    const body = byId('lookup-stages').tBodies[0];
    body.replaceChildren();
    for (const [key, label] of lookupStages) {
      const stats = stages[key];
      if (key === 'selectorMs' && !stats?.count) continue;
      const row = body.insertRow();
      rowHeading(row, label);
      row.insertCell().textContent = count(stats?.count ?? 0);
      row.insertCell().textContent = duration(stats?.median);
      row.insertCell().textContent = duration(stats?.p90);
    }
  }

  function paintLookup() {
    const latency = data.lookupLatency;
    const { release, baseSenses, learnedSenses } = data.catalog;
    byId('catalog-status').textContent = 'Active release ' + release.id + ' · ' +
      count(baseSenses) + (baseSenses === 1 ? ' base sense · ' : ' base senses · ') +
      count(learnedSenses) + (learnedSenses === 1 ? ' learned sense' : ' learned senses');
    const hasSamples = Boolean(latency?.count);
    byId('lookup-latency-empty').hidden = hasSamples;
    byId('lookup-latency-data').hidden = !hasSamples;
    if (!hasSamples) return;

    const select = byId('lookup-route');
    const previous = select.value;
    const body = byId('lookup-routes').tBodies[0];
    const all = node('option', 'All routes');
    all.value = '';
    select.replaceChildren(all);
    body.replaceChildren();
    for (const group of [{ ...latency, route: 'All routes' }, ...latency.routes]) {
      const row = body.insertRow();
      rowHeading(row, group.route);
      const lookups = row.insertCell();
      lookups.textContent = count(group.count);
      lookups.dataset.label = 'Lookups';
      for (const key of ['serverMs', 'clientMs']) {
        const cell = row.insertCell();
        cell.dataset.label = key === 'serverMs' ? 'Server reply' : 'Gesture to answer';
        const stats = group.stages[key];
        if (stats?.count) {
          cell.append(node('div', 'Median ' + duration(stats.median)), node('div', 'p90 ' + duration(stats.p90)));
          if (stats.count < group.count) note(cell, count(stats.count) + (stats.count === 1 ? ' sample' : ' samples'));
        } else cell.textContent = duration(null);
      }
    }
    for (const group of latency.routes) {
      const option = node('option', group.route);
      option.value = group.route;
      select.append(option);
    }
    select.value = latency.routes.some(route => route.route === previous) ? previous : '';
    paintLookupStages();
    const list = byId('lookup-slowest-list');
    list.replaceChildren(...latency.slowest.map(slowLookup));
    paintTimes(list);
  }

  function paintList(from = 0) {
    const actions = view === 'actions';
    const rows = sortRows(data[view], order[view], actions);
    const total = actions ? rows.length : data.summary.calls;
    const table = byId('ledger');
    const headers = actions ? ['App action or session', 'Start', 'Model calls', 'Time', 'Model spend']
      : ['Model call', 'App action', 'Start', 'Input / output tokens', 'Latency', 'Model spend'];
    if (from === 0) {
      disclosure.close(table);
      table.replaceChildren();
      table.setAttribute('aria-label', actions ? 'App actions' : 'Model calls');
      const header = table.createTHead().insertRow();
      headers.forEach((label, i) => {
        const th = node('th', label, i >= (actions ? 2 : 3) ? 'numeric' : '');
        if (label === 'Start') th.id = 'start-heading';
        th.scope = 'col'; header.append(th);
      });
      table.createTBody();
    }
    const body = table.tBodies[0];
    rows.slice(from, visible).forEach(row => {
      const tr = body.insertRow();
      tr.className = 'ledger-item';
      const target = body.insertRow();
      target.insertCell().colSpan = headers.length;
      const cell = (value, secondary) => {
        const index = tr.cells.length;
        const td = tr.insertCell();
        if (index >= (actions ? 2 : 3)) td.className = 'numeric';
        td.dataset.label = headers[index];
        if (typeof value === 'string') td.textContent = value;
        else td.append(value);
        note(td, secondary);
        return td;
      };
      const session = row.kind === 'session';
      const pick = traceButton(session ? row.label + ' session' : row.label, row.actionId ?? row.id, target, view + '-trace-' + row.id);
      if (!actions) pick.dataset.call = row.id;
      if (actions) {
        if (session) {
          pick.dataset.session = row.id;
          cell(pick, count(row.answered) + (row.answered === 1 ? ' card answered' : ' cards answered') + ' · '
            + count(row.lookups) + (row.lookups === 1 ? ' lookup' : ' lookups'));
        } else note(cell(pick, outcome(row)), comparisonNote(row.comparison));
        cell(timestamp(row.startedAt, 'ledger-start'));
        cell(count(row.callCount));
        if (row.phase === 'background') cell('—', 'Background action');
        else cell(duration(elapsed(row)), session ? 'First to last activity' : 'Server reply');
        cell(actionSpend(row), row.unpriced ? count(row.unpriced) + ' unpriced' : '');
      } else {
        const model = cell(pick, identity(row));
        noteProvider(model, row);
        cell(row.actionLabel, row.phase);
        cell(timestamp(row.startedAt, 'ledger-start'));
        cell(count(row.inputTokens) + ' / ' + count(row.outputTokens));
        cell(duration(elapsed(row)), outcome(row));
        cell(money(row.costUsd), row.costUsd === null ? '' : row.costSource);
      }
    });
    paintTimes(table);
    const noun = actions ? (total === 1 ? 'entry' : 'entries') : 'model calls';
    let message = rows.length === 0 ? 'No ' + noun + ' in this period.'
      : 'Showing ' + count(Math.min(visible, rows.length)) + ' of ' + count(total) + ' ' + noun + '.';
    if (actions && rows.length) {
      message += ' Each session counts as one entry. Totals include later calls.';
      if (data.truncatedActions) message += ' List based on the newest 250 actions, with sessions shown in full.';
    } else if (!actions && data.truncatedCalls) message += ' Ordering covers the newest ' + count(rows.length) + '.';
    byId('row-count').textContent = message;
    byId('more').hidden = visible >= rows.length;
  }

  function paintTrace(content, trace, callId) {
    const { action, spans, lookup, lookupDecisionId, typedRecallShadow, preparation } = trace;
    const { entries, throughMs } = traceLayout(action, spans);
    content.append(node('h2', action.label));
    const info = node('div', undefined, 'byline');
    const preparing = preparation !== undefined;
    if (!preparing && action.reference) info.append(action.reference + ' · ');
    info.append(timestamp(action.startedAt));
    if (!preparing && action.outcome && !['ok', 'error', 'interrupted'].includes(action.outcome)) {
      info.append(' · ' + action.outcome);
    }
    if (preparation?.trigger && !action.label.endsWith(preparation.trigger)) info.append(' · ' + preparation.trigger);
    paintTimes(info);
    content.append(info);
    const annotations = [];
    if (action.phase === 'foreground' && action.finishedAt) annotations.push('Server reply ' + duration(elapsed(action)));
    const estimated = preparing && spans.some(s => s.kind === 'model' && s.costSource === 'estimated');
    annotations.push(traceStatus(trace, throughMs),
      count(action.callCount) + (preparing && action.callCount === 1 ? ' model call' : ' model calls'),
      actionSpend(action) + (estimated ? ' estimated model spend' : ' model spend'));
    content.append(node('div', annotations.join(' · ')));
    if (lookup) {
      content.append(node('h3', lookup.route));
      if (lookup.gesture) content.append(lookupGesture(lookup.gesture));
      content.append(lookupTimings(lookup.timings));
      if (lookup.comparison) content.append(lookupComparison(lookup.comparison, lookup.comparisonRecheckId));
      if (lookupDecisionId) {
        const label = lookup.comparisonRecheckId ? 'View original lookup and senses' : 'View senses and growth receipt';
        content.append(receiptLink(label, lookupDecisionId));
      }
    }
    if (typedRecallShadow) content.append(recallShadowAnswer(typedRecallShadow));
    if (preparing) {
      const story = preparationStory(preparation, entries, { node, timestamp, outcome });
      paintTimes(story);
      const details = node('details', undefined, 'call-details');
      details.open = !!callId;
      details.append(node('summary', 'Show call details'),
        node('p', ['Action', outcome(action), action.reference].filter(Boolean).join(' · '), 'context'));
      content.append(story, details);
      content = details;
    }
    const list = node('ol', undefined, 'trace-list');
    list.setAttribute('aria-label', 'Action timeline');
    for (const entry of entries) {
      const {row, kind} = entry;
      const reply = kind === 'reply';
      const li = node('li', undefined, 'trace-row');
      li.dataset.open = String(entry.duration === null);
      li.dataset.kind = kind;
      if (row.id === callId) {
        li.classList.add('current');
        li.setAttribute('aria-current', 'true');
        li.setAttribute('aria-label', 'Selected model call, step ' + entry.ordinal + ', ' + row.label + ', ' + outcome(row));
      }
      const name = node('div', undefined, 'trace-name');
      name.style.setProperty('--depth', String(entry.depth));
      name.append(node('span', '#' + entry.ordinal + ' ', 'step'), node('strong', reply ? 'Server reply' : row.label));
      note(name, reply ? 'Foreground' : [kind, row.phase, entry.parent ? 'inside #' + entry.parent : null].filter(Boolean).join(' · '));
      if (entry.dependencies.length) note(name, (entry.retry ? 'Retry after ' : 'After ') + entry.dependencies.join(', '));
      const timing = node('div', undefined, 'trace-timing');
      const track = node('div', undefined, 'track');
      track.setAttribute('aria-hidden', 'true');
      const bar = node('span', undefined, 'mark');
      const scale = Math.max(1, throughMs);
      bar.style.setProperty('--offset', Math.max(0, 100 * entry.start / scale) + '%');
      bar.style.setProperty('--length', 100 * (entry.duration ?? 0) / scale + '%');
      track.append(bar); timing.append(track);
      const times = ['+' + duration(entry.start)];
      if (!reply && entry.duration !== null) times.push(duration(entry.duration) + ' duration');
      timing.append(node('small', times.join(' · ')));
      const result = node('div', outcome(row), 'trace-outcome');
      if (!reply && row.reference) note(result, row.reference);
      if (kind === 'model') {
        note(result, identity(row));
        noteProvider(result, row);
        const spend = row.costUsd === null ? 'Unpriced' : money(row.costUsd) + ' ' + row.costSource;
        note(result, [spend, count(row.inputTokens) + ' in', count(row.outputTokens) + ' out'].join(' · '));
        const tokenDetails = [];
        if (row.cachedTokens !== null) tokenDetails.push(count(row.cachedTokens) + ' cached input');
        if (row.writeTokens != null) tokenDetails.push(count(row.writeTokens) + ' cache write');
        if (row.reasoningTokens !== null) tokenDetails.push(count(row.reasoningTokens) + ' reasoning output');
        if (tokenDetails.length || row.pricingBasis) {
          const detail = node('details');
          detail.append(node('summary', 'Accounting details'));
          note(detail, tokenDetails.join(' · '));
          if (row.pricingBasis) {
            const basis = JSON.parse(row.pricingBasis);
            const rates = basis.perMillion;
            note(detail, basis.tier + ' USD per million tokens · ' + basis.asOf);
            const prices = ['input ' + money(rates.input), 'cached ' + money(rates.cached), 'output ' + money(rates.output)];
            if (rates.write != null) prices.push('cache write ' + money(rates.write));
            if (basis.extendedWriteTokens) prices.push('12-hour write ' + money(basis.extendedWritePerMillion));
            note(detail, prices.join(' · '));
          }
          result.append(detail);
        }
      }
      li.append(name, timing, result);
      if (kind === 'model' && row.lookupCall) li.append(lookupCallInputs(row.lookupCall));
      list.append(li);
    }
    if (entries.length) content.append(list);
    else content.append(node('p', 'No child steps recorded.', 'byline'));
  }

  function paintSession(content, actions, signal) {
    const list = node('ol', undefined, 'activity-session-actions');
    list.setAttribute('aria-label', 'Session actions, oldest first');
    const nested = createTraceDisclosure(showTrace);
    signal.addEventListener('abort', () => nested.close(), { once: true });
    for (const row of actions) {
      const item = node('li');
      const line = node('div', undefined, 'session-line');
      const target = node('div');
      const pick = traceButton(row.label, row.id, target, 'session-trace-' + row.id);
      pick.addEventListener('click', event => {
        event.stopPropagation();
        openDetail(nested, pick, target);
      });
      line.append(pick, timestamp(row.startedAt), node('span', outcome(row)),
        node('span', count(row.callCount) + (row.callCount === 1 ? ' call' : ' calls') + ' · ' + actionSpend(row)));
      note(line, comparisonNote(row.comparison));
      item.append(line, target);
      list.append(item);
    }
    paintTimes(list);
    content.replaceChildren(list);
  }

  async function showTrace(button, content, signal) {
    const session = button.dataset.session;
    const trace = byId('trace-template').content.firstElementChild.cloneNode(true);
    if (session) trace.setAttribute('aria-label', 'Session detail');
    content.replaceChildren(trace);
    const status = trace.querySelector('[role="status"]');
    status.textContent = session ? 'Loading session…' : 'Loading action…';
    try {
      const path = session ? 'session/' + encodeURIComponent(session) : encodeURIComponent(button.dataset.action);
      const response = await journalRequest('/api/operator/activity/' + path, { signal });
      if (!response.ok) throw Error(String(response.status));
      const detail = await response.json();
      if (signal.aborted) return;
      if (session) paintSession(content, detail.actions, signal);
      else paintTrace(trace, detail, button.dataset.call);
      status.textContent = '';
    } catch (error) {
      if (signal.aborted) return;
      status.textContent = 'Could not load this ' + (session ? 'session' : 'action') + ' (' + error.message + ').';
      const retry = node('button', 'Retry detail', 'outlined');
      retry.type = 'button';
      retry.addEventListener('click', () => {
        button.focus();
        void showTrace(button, content, signal);
      });
      trace.append(retry);
    }
  }

  function setView(next) {
    view = next; visible = 12;
    switches.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.view === view)));
    const select = byId('order');
    select.replaceChildren();
    for (const [key, label] of Object.entries(sorts)) {
      if (view === 'calls' && key === 'calls') continue;
      const option = node('option', label);
      option.value = key; select.append(option);
    }
    select.value = order[view];
    paintList();
  }

  async function load() {
    periodRequest?.abort();
    disclosure.close();
    const request = new AbortController();
    periodRequest = request;
    const hours = Number(byId('period').value);
    byId('status').textContent = 'Loading activity…';
    byId('activity-data').hidden = true;
    try {
      const response = await journalRequest('/api/operator/activity?hours=' + hours, { signal: request.signal });
      if (!response.ok) throw Error(String(response.status));
      const snapshot = await response.json();
      if (request.signal.aborted) return;
      data = snapshot;
      byId('status').textContent = '';
      byId('activity-data').hidden = false;
      paintSummary(hours);
      paintReaderComparisons();
      paintRecallShadow();
      paintLookup();
      setView(view);
    } catch (error) {
      if (!request.signal.aborted) byId('status').textContent = 'Could not load model activity (' + error.message + '). Use Refresh to retry.';
    }
  }

  switches.forEach(button => button.addEventListener('click', () => setView(button.dataset.view)));
  byId('refresh').addEventListener('click', load);
  byId('period').addEventListener('change', load);
  byId('order').addEventListener('change', event => { order[view] = event.target.value; paintList(); });
  byId('more').addEventListener('click', () => {
    const from = visible;
    visible += 24;
    paintList(from);
    byId('ledger').querySelectorAll('tr.ledger-item button')[from]?.focus();
  });
  function openTrace(event) {
    const button = event.target.closest('tr.ledger-item')?.querySelector('button')
      ?? event.target.closest('button[data-action]');
    if (!button) return;
    openDetail(disclosure, button, byId(button.getAttribute('aria-controls')));
  }
  function openDetail(controller, button, target) {
    void controller.toggle(button, target);
    if (target.hidden) return;
    const loadingHeight = target.getBoundingClientRect().height;
    // Keyboard activation can restore the old scroll position after the click.
    requestAnimationFrame(() => {
      if (target.hidden || document.activeElement !== button) return;
      const previewBottom = target.getBoundingClientRect().top + loadingHeight;
      if (button.getBoundingClientRect().top < 0 || previewBottom > document.documentElement.clientHeight) {
        button.scrollIntoView({ block: 'start' });
      }
    });
  }
  byId('ledger').addEventListener('click', openTrace);
  byId('lookup-slowest-list').addEventListener('click', openTrace);
  byId('recall-shadow-versions').addEventListener('click', openTrace);
  byId('lookup-route').addEventListener('change', paintLookupStages);
  void load();
}

if (typeof document !== 'undefined' && !session?.signal.aborted) startPage();
