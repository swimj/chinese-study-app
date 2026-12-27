// A writer can make several calls before the Journal accepts or rejects one
// draft. Keep the chronology and accounting in the original action timeline.
function runResult({ cards, failure }) {
  if (failure != null) return 'Comparison failed';
  if (!cards.length) return 'No cards selected';
  const ready = cards.filter(c => c.result === 'ready');
  const retried = ready.filter(c => c.attempts.some(a => a.outcome === 'rejected')).length;
  const result = ready.length !== cards.length ? ready.length + ' of ' + cards.length + ' ready'
    : cards.length === 1 ? 'Ready' : cards.length === 2 ? 'Both ready' : 'All ' + cards.length + ' ready';
  const parts = [result];
  if (retried) parts.push(retried === 1 ? '1 after a retry' : retried + ' after retries');
  for (const state of ['deferred', 'failed', 'invalidated', 'incomplete', 'unknown']) {
    const n = cards.filter(c => c.result === state).length;
    if (n) parts.push(n + ' ' + (state === 'unknown' ? 'without a recorded result' : state));
  }
  return parts.join(' · ');
}

const eventNames = {
  answer: 'Answered', revealed: 'Answer revealed', skip: 'Deferred for today',
  admissionWithdrawn: 'Withdrawn', admissionWithdrawalUndone: 'Withdrawal undone',
  lesson: 'Lesson completed', refresh: 'Refresh choice recorded', reminder: 'Reminder acknowledged',
  knownContrast: 'Marked as known',
};
const verdicts = {
  ready: 'Accepted', rejected: 'Rejected', failed: 'Failed', deferred: 'Deferred', invalidated: 'Invalidated',
};

function answered(exercise) {
  return exercise.servings.some(s => s.events.some(e => e.kind === 'answer' || e.kind === 'reminder'));
}

export function preparationStory(run, entries, { node, timestamp, outcome }) {
  const story = node('section', undefined, 'preparation');
  if (!run) {
    story.append(node('p', 'No selection record was saved for this action.'));
    return story;
  }
  function disclosure(label) {
    const details = node('details');
    details.append(node('summary', label));
    return details;
  }
  function field(label, value) {
    const line = node('p');
    line.append(node('strong', label + ' '), value);
    return line;
  }
  const steps = new Map(entries.map(entry => [entry.row.id, entry]));
  function writer(jobId) {
    const job = steps.get(jobId);
    if (!job) return 'No matching writer job in this row';
    const calls = entries.filter(entry => {
      if (entry.kind !== 'model') return false;
      let parent = entry.parent;
      while (parent) {
        if (parent === job.ordinal) return true;
        parent = entries[parent - 1].parent;
      }
      return false;
    });
    const results = calls.map(({ ordinal, row }) => 'Call #' + ordinal + ' ' + (row.outcome === 'ok' ? 'completed' : outcome(row)));
    if (!calls.length) results.push('No model call recorded');
    if (job.row.outcome !== 'ok') results.push('Writer job ' + outcome(job.row));
    return results.join(' · ');
  }

  function attempts(card) {
    const list = node('ol', undefined, 'writer-attempts');
    card.attempts.forEach((attempt, i) => {
      const item = node('li');
      const verdict = verdicts[attempt.outcome] ?? attempt.outcome;
      item.append(node('strong', 'Attempt ' + (i + 1) + ' · ' + verdict));
      if (attempt.step) item.append(' · ' + attempt.step);
      const line = node('div', undefined, 'context');
      if (attempt.at) line.append(timestamp(attempt.at), ' · ');
      line.append(writer(attempt.jobId));
      if (attempt.uncertain) line.append(' (uncertain match by order)');
      item.append(line);
      if (attempt.outcome === 'rejected' || attempt.draft != null) {
        const rejection = disclosure('Rejection reason and draft');
        rejection.append(node('p', attempt.reason || 'Reason not recorded.'));
        const draft = attempt.draft?.action?.exercise ?? attempt.draft;
        if (typeof draft?.prompt === 'string') {
          rejection.append(field('Prompt', draft.prompt));
          if (draft.answer) rejection.append(field('Expected answer', draft.answer));
          if (draft.explanation) rejection.append(field('Explanation', draft.explanation));
          const full = disclosure('Full draft');
          full.append(node('pre', JSON.stringify(attempt.draft, null, 2)));
          rejection.append(full);
        } else rejection.append(node('pre', draft == null ? 'Draft not recorded.' : JSON.stringify(draft, null, 2)));
        item.append(rejection);
      } else if (attempt.outcome !== 'ready') item.append(node('p', attempt.reason || 'Reason not recorded.'));
      list.append(item);
    });
    for (const id of card.unmatched) {
      const item = node('li');
      item.append(node('strong', 'Journal result not recorded'), node('div', writer(id), 'context'));
      list.append(item);
    }
    if (!card.attempts.length) list.append(node('li', 'No preparation attempts recorded.'));
    if (card.attempts.at(-1)?.outcome === 'rejected' && card.result !== 'ready')
      list.append(node('li', 'No retry result recorded.'));
    return list;
  }

  function sinceThen(card, servings) {
    const since = node('div', undefined, 'since-then');
    since.append(node('strong', 'Since then'));
    function fact(line, label, at) {
      line.append(' · ' + label + ' ', at ? timestamp(at) : '(time not recorded)');
    }
    for (const serving of servings) {
      const line = node('div', serving.reason || 'Practice');
      fact(line, 'Assigned', serving.assigned);
      if (serving.shown) fact(line, 'Shown', serving.shown);
      else line.append(' · Display not recorded');
      for (const event of serving.events) fact(line, eventNames[event.kind], event.at);
      since.append(line);
    }
    if (card?.status === 'invalidated') {
      fact(since, 'Withdrawn', card.statusAt);
      since.append(' · ' + card.detail);
    } else if (card?.status === 'deferred' || card?.status === 'failed') {
      fact(since, verdicts[card.status], card.statusAt);
      if (!card.attempts.length) since.append(' · ' + card.detail);
    } else if (card?.status === 'ready' && servings.length) since.append(' · Back in the ready pool');
    else if (card?.status === 'assigned' && !servings.length) since.append(' · Assigned, session details not recorded');
    else if (!servings.length) since.append(' · No assignment recorded');
    return since;
  }

  function exerciseView(exercise, card) {
    const part = node('div', undefined, 'prepared-exercise');
    part.append(field(card ? 'Prompt' : 'Follow-up', exercise.prompt || 'Not recorded'));
    const writing = field('Writer', exercise.writerVersion || 'not recorded');
    if (exercise.writtenAt) writing.append(' · Written ', timestamp(exercise.writtenAt));
    else writing.append(' · Writing time not recorded');
    part.append(writing);
    for (const text of [exercise.instruction, exercise.hint, exercise.translation, exercise.choices?.join(' / ')]) {
      if (text) part.append(node('p', text));
    }
    if (exercise.expected) {
      const answer = field('Expected answer', exercise.expected);
      if (answered(exercise)) part.append(answer);
      else {
        const reveal = disclosure('Show expected answer');
        reveal.append(answer);
        part.append(reveal);
      }
    } else if (!['refresh', 'lesson'].includes(exercise.kind)) part.append(node('p', 'Expected answer not recorded.'));
    const detail = disclosure('Explanation and source');
    detail.append(field('Explanation', exercise.explanation || 'Not recorded'), field('Source', exercise.source || 'Not recorded'));
    part.append(detail, sinceThen(card, exercise.servings));
    return part;
  }

  story.append(node('h3', runResult(run)));
  if (run.legacyComparison) story.append(node('p', 'This older comparison recorded writer jobs in separate rows.'));
  if (run.single) story.append(node('p', 'This older row covers one selection from the run.'));
  if (run.failure != null) story.append(node('p', run.failure || 'Reason not recorded.'));
  else {
    const counts = [run.cards.length + ' selected'];
    for (const state of ['deferred', 'declined']) {
      const n = run.others.filter(o => o.decision === state).length;
      if (n) counts.push(n + ' ' + state);
    }
    story.append(node('p', counts.join(' · '), 'context'));
  }
  run.cards.forEach((card, index) => {
    const section = node('section', undefined, 'preparation-card');
    const title = 'Card ' + (index + 1);
    const focus = (run.scheduled ? card.forms.join(' / ') : card.focus) || 'Focus not recorded';
    const reason = card.due ? (card.stage === 'checkup' ? 'Checkup' : 'Review') + ' due ' + card.due
      : [card.rationale, card.adjustment].filter(Boolean).join(' · ') || 'Reason not recorded';
    const spoils = text => card.exercises.some(e => e.expected && !answered(e) && text.includes(e.expected));
    section.append(node('h4', spoils(focus) ? title : title + ' · ' + focus));
    // A review word that is itself the answer already has a disclosure.
    const hiddenFocus = spoils(focus) && !card.exercises.some(e => e.expected === focus);
    if (hiddenFocus || spoils(reason)) {
      const why = disclosure('Show selection details');
      if (hiddenFocus) why.append(node('p', focus));
      if (spoils(reason)) why.append(node('p', reason));
      section.append(why);
    }
    if (!spoils(reason)) section.append(node('p', reason));
    section.append(attempts(card));
    card.exercises.forEach((exercise, i) => section.append(exerciseView(exercise, i ? null : card)));
    if (!card.exercises.length) section.append(node('p', 'No prepared exercise recorded.'), sinceThen(card, []));
    story.append(section);
  });
  if (run.others.length) {
    const rest = disclosure('Deferred and declined selections');
    for (const item of run.others) rest.append(field(item.focus, [item.decision, item.rationale, item.reason].filter(Boolean).join(' · ')));
    story.append(rest);
  }
  return story;
}
