const endpoint = '/api/operator/invitations';
const dates = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function setup(request) {
  const form = document.querySelector('form');
  const email = document.getElementById('email');
  const send = form.querySelector('button');
  const result = document.getElementById('result');
  const refresh = document.getElementById('refresh');
  const setup = document.getElementById('setup');
  const learners = document.getElementById('learners');
  const invites = document.getElementById('invites');
  const history = invites.closest('section');
  const empty = document.getElementById('empty');
  const load = document.getElementById('load');
  let busy = false;

  function lock(value) {
    busy = value;
    for (const button of document.querySelectorAll('main form button, main section button'))
      button.setAttribute('aria-disabled', String(value));
  }

  function message(text, error = false) {
    result.classList.toggle('error', error);
    result.textContent = text;
  }

  function row(list, { email, status, sent }, label) {
    const item = document.createElement('li');
    const address = document.createElement('div');
    address.textContent = email;
    if (sent !== undefined) {
      const time = document.createElement('time');
      time.dateTime = new Date(sent).toISOString();
      time.textContent = 'Sent ' + dates.format(sent);
      address.append(time);
    }
    const state = document.createElement('span');
    state.className = 'state ' + status;
    state.textContent = label;
    const actions = document.createElement('div');
    actions.className = 'actions';
    item.append(address, state, actions);
    list.append(item);
    return function button(label, data, prompt) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.className = data.action;
      button.setAttribute('aria-label', label + ' for ' + email);
      button.onclick = () => {
        if (!busy && confirm(prompt)) change(data, email);
      };
      actions.append(button);
    };
  }

  function renderPeople(people) {
    learners.replaceChildren();
    const labels = { ready: 'Signed up', joined: 'Joined', off: 'Access off', reserved: 'Reserved' };
    for (const person of people) {
      const { email, status, id } = person;
      const button = row(learners, person, labels[status]);
      if (status === 'ready') button('Create journal', { action: 'open', person: id },
        'Create an empty journal for ' + email + '? They’ll have access immediately.');
      if (status === 'joined') button('Turn access off', { action: 'disable', person: id },
        'Turn access off for ' + email + '? Their journal will close and background work will pause. Everything they saved will stay in place.');
      if (status === 'off') button('Turn access on', { action: 'enable', person: id },
        'Restore access to the same journal for ' + email + '? Background work will resume.');
    }
  }

  function renderInvites(rows) {
    invites.replaceChildren();
    const seen = new Set();
    for (const invite of rows) {
      const { email, status, id } = invite;
      const button = row(invites, invite, status[0].toUpperCase() + status.slice(1));
      if (status !== 'accepted' && !seen.has(email.toLowerCase())) {
        const prompt = status === 'pending' ? 'Cancel the current link and send a new invitation to ' : 'Send a new invitation to ';
        button('Send again', { action: 'resend', id, status }, prompt + email + '?');
      }
      if (status === 'pending') button('Cancel', { action: 'cancel', id }, 'Cancel the invitation for ' + email + '? The link will stop working.');
      seen.add(email.toLowerCase());
    }
  }

  async function read() {
    load.textContent = 'Loading people and invitations…';
    try {
      const response = await request(endpoint);
      const data = await response.json();
      if (!response.ok) {
        learners.replaceChildren();
        history.hidden = true;
        load.textContent = data.error || 'Couldn’t load invitations. Try Refresh.';
        return;
      }
      if (data.unavailable) {
        form.hidden = learners.closest('section').hidden = history.hidden = true;
        setup.textContent = data.unavailable;
        setup.hidden = false;
        return;
      }
      renderPeople(data.people);
      renderInvites(data.invitations);
      history.hidden = false;
      empty.hidden = !!data.invitations.length;
      load.textContent = data.people.length ? '' : 'No learners have signed up yet.';
    } catch {
      learners.replaceChildren();
      history.hidden = true;
      load.textContent = 'Couldn’t load invitations. Try Refresh.';
    }
  }

  async function change(data, address) {
    lock(true);
    email.readOnly = true;
    const cancel = data.action === 'cancel';
    const access = { open: 'Journal created for ', enable: 'Access restored for ', disable: 'Access turned off for ' }[data.action];
    let reload = true;
    message(access ? 'Updating access…' : cancel ? 'Cancelling invitation…' : 'Sending invitation…');
    try {
      const response = await request(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
      });
      const body = await response.json();
      if (response.ok && (access ? body.changed : cancel ? body.cancelled : body.sent)) {
        message((access || (cancel ? 'Invitation cancelled for ' : 'Invitation sent to ')) + address + '.');
        if (data.action === 'send') email.value = '';
      } else {
        // A partial replacement or lost reply can change the list even on failure.
        reload = body.refresh;
        message(body.error || body.unavailable || 'Check the invitation list before trying again.', true);
      }
    } catch {
      message('Reply lost. Check the list before trying again.', true);
    }
    if (learners.contains(document.activeElement) || invites.contains(document.activeElement)) result.focus();
    email.readOnly = false;
    if (reload) await read();
    lock(false);
  }

  form.onsubmit = event => {
    event.preventDefault();
    if (busy) return;
    if (!email.validity.valid) {
      message('Enter a valid email address.', true);
      email.focus();
      return;
    }
    change({ action: 'send', email: email.value }, email.value);
  };
  refresh.onclick = async () => {
    if (busy) return;
    message('');
    lock(true);
    await read();
    lock(false);
  };
  lock(true);
  read().then(() => {
    send.disabled = false;
    lock(false);
  });
}
