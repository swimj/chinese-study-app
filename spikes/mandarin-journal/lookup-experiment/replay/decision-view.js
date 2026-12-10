(() => {
  const panel = new URLSearchParams(location.search).get('decisions');
  if (panel === null) return;
  const missingSenses = panel === 'missing-senses';
  const contextMatrix = panel === 'context';

  const get = id => document.getElementById(id);
  get('answer-replay').hidden = true;
  get('decision-replay').hidden = false;
  const [navId, title, filename] = contextMatrix ? ['context-mode', 'Decision context', 'context.js']
    : missingSenses ? ['missing-mode', 'Missing-sense menus', 'missing-senses.js']
    : ['decision-mode', 'Reader lookup decision eval', 'decisions.js'];
  get(navId).setAttribute('aria-current', 'page');
  document.querySelector('h1').textContent = document.title = title;

  // Only the decision view needs the export. A classic script also works from file://.
  const dataScript = document.createElement('script');
  dataScript.src = filename;
  dataScript.onload = () => {
    const data = window.DECISION_EVAL;
    if (!data) showMessage('Decision results are unavailable. Check the replay export.');
    else if (!data.cases.length) showMessage('The replay export contains no decision cases.');
    else renderDecisionReplay(data);
  };
  dataScript.onerror = () => showMessage('Decision results are unavailable. Check the replay export.');
  document.head.append(dataScript);

  function showMessage(message) {
    get('decision-message').textContent = message;
  }

  function element(tag, value, className) {
    const node = document.createElement(tag);
    if (value !== undefined) node.textContent = value;
    if (className) node.className = className;
    return node;
  }

  function fact(label, value) {
    const node = element('div');
    node.append(element('dt', label), element('dd', value));
    return node;
  }

  const duration = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
  const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });
  const dollars = new Intl.NumberFormat('en-US', {
    style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 8,
  });
  const probability = new Intl.NumberFormat(undefined, { style: 'percent', maximumSignificantDigits: 6 });
  const isCorrect = row => !row.error && row.prediction === row.gold;

  function formatProbability(value) {
    return value == null ? 'Unavailable' : probability.format(value);
  }

  function formatRatio(numerator, denominator) {
    return denominator ? percent.format(numerator / denominator) + ' (' + numerator + '/' + denominator + ')' : '—';
  }

  function percentile(sorted, quantile) {
    return sorted[Math.ceil(sorted.length * quantile) - 1];
  }

  function labelFor(value, question, fixture) {
    if (value == null) return 'Unavailable';
    if (question === 'unit') return value === 'yes' ? 'Yes' : 'No';
    if (value === 'none') return 'No matching sense';
    return fixture.options.find(option => option.id === value)?.label ?? value;
  }

  function renderDecisionReplay({ cases, rows, thresholds }) {
    const casesById = new Map(cases.map(fixture => [fixture.id, fixture]));
    const models = [...new Set(rows.map(row => row.model))];
    const question = get('decision-question');
    const threshold = get('decision-threshold');
    const passage = get('decision-case');
    const model = get('decision-model');
    if (missingSenses || contextMatrix) question.value = 'sense';

    threshold.add(new Option('No cutoff', ''));
    for (const cutoff of thresholds) threshold.add(new Option(formatProbability(cutoff), cutoff));
    if (contextMatrix) {
      // The archived matrix predates per-row cutoffs in the replay export.
      threshold.value = String(rows[0].threshold ?? 0.90);
      get('decision-overview').querySelector('summary').textContent = 'Presentation results';
      get('decision-model-label').textContent = 'Presentation';
    }
    for (const fixture of cases) passage.add(new Option(fixture.span + ' · ' + fixture.id, fixture.id));
    model.add(new Option(contextMatrix ? 'All presentations' : 'All models', ''));
    for (const name of models) model.add(new Option(name, name));

    const cutoff = () => threshold.value === '' ? null : Number(threshold.value);
    const accepts = row => {
      if (row.error || row.prediction === null) return false;
      const positive = row.question === 'unit' ? row.prediction === 'yes'
        : casesById.get(row.caseId).options.some(option => option.id === row.prediction);
      const minimum = cutoff();
      return positive && (minimum === null || (row.confidence != null && row.confidence >= minimum));
    };

    const canApplyCutoff = trials => cutoff() === null || trials.some(row => !row.error && row.confidence != null);

    function fastPathOutcomes(unitTrials, senseTrials) {
      const key = row => JSON.stringify([row.caseId, row.repeat]);
      const senses = new Map(senseTrials.map(row => [key(row), row]));
      const available = unitTrials.length > 0 && senseTrials.length > 0 &&
        canApplyCutoff(unitTrials) && canApplyCutoff(senseTrials);
      let accepted = 0;
      let correct = 0;
      for (const unit of unitTrials) {
        const sense = senses.get(key(unit));
        if (!sense || !accepts(unit) || !accepts(sense)) continue;
        accepted++;
        if (isCorrect(unit) && isCorrect(sense)) correct++;
      }
      const outcomes = element('dl', undefined, 'decision-fast-path');
      outcomes.append(
        fact('Fast-path coverage', available ? formatRatio(accepted, unitTrials.length) : 'Unavailable'),
        fact('Fast-path precision', available ? formatRatio(correct, accepted) : 'Unavailable'),
      );
      return outcomes;
    }

    function renderSummary() {
      const acceptLabel = question.value === 'unit' ? 'a Yes prediction' : 'a catalog sense prediction';
      const senseOnly = (missingSenses || contextMatrix) && question.value === 'sense';
      get('decision-metrics').textContent =
        'Coverage is the share of all trials with ' + acceptLabel + ' that meets the cutoff. ' +
        'Precision is the share of accepted trials that were correct. ' +
        'Numeric cutoffs require a confidence score. Accuracy and time include all trials. ' +
        (senseOnly ? 'The intended route shows the correct card when a sense fits and defers otherwise.' :
          contextMatrix ? 'The unit question independently checks each span.' :
          'The fast path requires a Yes and a catalog sense at the cutoff for the same passage and repeat.');
      const cards = [];
      for (const name of models) {
        const modelTrials = rows.filter(row => row.model === name);
        const unitTrials = modelTrials.filter(row => row.question === 'unit');
        const senseTrials = modelTrials.filter(row => row.question === 'sense');
        const trials = question.value === 'unit' ? unitTrials : senseTrials;
        if (!trials.length) continue;
        const card = element('li', undefined, 'decision-card');
        const outcomes = element('dl');
        const accepted = trials.filter(accepts);
        const available = canApplyCutoff(trials);
        const latencies = trials.map(row => row.latencyMs).sort((a, b) => a - b);
        const p50 = duration.format(percentile(latencies, .5));
        const p90 = duration.format(percentile(latencies, .9));
        const priced = trials.filter(row => row.costUsd != null);
        const total = priced.reduce((sum, row) => sum + row.costUsd, 0);
        const cost = priced.length ? dollars.format(total) : 'Unavailable';
        outcomes.append(
          fact('Accuracy', formatRatio(trials.filter(isCorrect).length, trials.length)),
          fact('Coverage', available ? formatRatio(accepted.length, trials.length) : 'Unavailable'),
          fact('Precision', available ? formatRatio(accepted.filter(isCorrect).length, accepted.length) : 'Unavailable'),
          fact('P50 / P90 time', p50 + ' / ' + p90 + ' ms'),
          fact('Reported cost', priced.length && priced.length < trials.length
            ? cost + ' (' + priced.length + '/' + trials.length + ' priced)' : cost),
          fact('Errors', trials.filter(row => row.error).length),
        );
        card.append(element('h3', name), outcomes);
        if (senseOnly) {
          const correctCards = accepted.filter(isCorrect).length;
          const deferrals = trials.filter(row => !row.error && row.gold === 'none' && !accepts(row)).length;
          outcomes.append(fact('Intended route with selector alone', available ? formatRatio(correctCards + deferrals, trials.length) : 'Unavailable'));
        } else if (!contextMatrix) card.append(fastPathOutcomes(unitTrials, senseTrials));
        cards.push(card);
      }
      if (!cards.length) cards.push(element('li', 'No trials for this question.'));
      get('decision-summary').replaceChildren(...cards);
    }

    function trialCard(row, fixture) {
      const card = element('li', undefined, 'decision-card');
      const decision = labelFor(row.prediction, row.question, fixture);
      const status = row.error ? 'Error' : isCorrect(row) ? 'Correct' : 'Incorrect';
      const statusClass = isCorrect(row) ? 'decision-correct' : 'decision-incorrect';
      const outcome = element('p');
      outcome.append(element('strong', status, statusClass));
      if (!row.error) {
        outcome.append(' · ' + decision);
        if (row.question === 'sense' && row.prediction !== 'none' && row.prediction !== null) {
          outcome.append(' (', element('code', row.prediction), ')');
        }
      }
      const data = element('dl');
      data.append(
        fact('Confidence', formatProbability(row.confidence)),
        fact('Elapsed time', duration.format(row.latencyMs) + ' ms'),
        fact('Reported cost', row.costUsd == null ? 'Unavailable' : dollars.format(row.costUsd)),
        fact('Accepted', accepts(row) ? 'Yes' : 'No'),
      );
      card.append(element('h4', 'Repeat ' + row.repeat), outcome, data);
      if (row.sent) {
        const sent = element('details');
        sent.append(element('summary', 'Passage sent · ' + row.sent.window + '/' + row.sent.format));
        const passage = element('p');
        passage.lang = 'zh-Hans';
        passage.append(fixture.context.slice(row.sent.start, fixture.start), element('mark', fixture.span),
          fixture.context.slice(fixture.start + fixture.span.length, row.sent.end));
        sent.append(passage);
        card.append(sent);
      }
      if (row.error) card.append(element('p', row.error, 'muted'));
      const probabilities = element('details');
      probabilities.append(element('summary', 'Option probabilities'));
      if (row.probabilities) {
        const list = element('ul');
        const choices = row.question === 'unit' ? ['yes', 'no'] : [...fixture.options.map(option => option.id), 'none'];
        for (const choice of choices) {
          const item = element('li');
          item.append(labelFor(choice, row.question, fixture));
          if (row.question === 'sense' && choice !== 'none') item.append(' (', element('code', choice), ')');
          item.append(' · ' + formatProbability(row.probabilities[choice]));
          list.append(item);
        }
        probabilities.append(list);
      } else {
        probabilities.append(element('p', 'Unavailable for this trial.', 'muted'));
      }
      card.append(probabilities);
      return card;
    }

    function renderTrials() {
      const fixture = casesById.get(passage.value);
      const visibleModels = model.value ? [model.value] : models;
      const groups = [];
      for (const name of visibleModels) {
        const trials = rows.filter(row => row.caseId === fixture.id && row.model === name && row.question === question.value);
        if (!trials.length) continue;
        const group = element('div');
        const cards = element('ul', undefined, 'decision-grid decision-repeat');
        cards.append(...trials.sort((a, b) => a.repeat - b.repeat).map(row => trialCard(row, fixture)));
        group.append(element('h3', name), cards);
        groups.push(group);
      }
      if (!groups.length) groups.push(element('p', 'No trials for this selection.'));
      get('decision-repeats').replaceChildren(...groups);
    }

    function renderPassage() {
      const fixture = casesById.get(passage.value);
      const end = fixture.start + fixture.span.length;
      get('decision-context').replaceChildren(
        fixture.context.slice(0, fixture.start),
        element('mark', fixture.context.slice(fixture.start, end)),
        fixture.context.slice(end),
      );
      const sense = fact('Expected catalog sense', labelFor(fixture.senseGold ?? 'none', 'sense', fixture));
      if (fixture.senseGold !== null) sense.lastChild.append(' (', element('code', fixture.senseGold), ')');
      get('decision-expected').replaceChildren(fact('Expected lexical unit', fixture.unitGold ? 'Yes' : 'No'), sense);
      const options = fixture.options.map(option => {
        const item = element('li', option.label + ' (');
        item.append(element('code', option.id), ')');
        return item;
      });
      if (!options.length) options.push(element('li', 'No catalog choices supplied.'));
      get('decision-options').replaceChildren(...options);
      get('decision-rationale').textContent = fixture.rationale;
      get('decision-provenance').textContent = fixture.provenance;
      renderTrials();
    }

    function renderQuestion() {
      renderSummary();
      renderTrials();
    }

    question.onchange = renderQuestion;
    threshold.onchange = renderQuestion;
    passage.onchange = renderPassage;
    model.onchange = renderTrials;
    renderSummary();
    renderPassage();
    get('decision-message').hidden = true;
    get('decision-results').hidden = false;
  }
})();
