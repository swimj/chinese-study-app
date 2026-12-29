const endpoint = '/api/operator/invitations';
const dates = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function setup(request) {
  const form = document.querySelector('form');
  const email = document.getElementById('email');
  const send = form.querySelector('button');
  const result = document.getElementById('result');
  const refresh = document.getElementById('refresh');
  const setup = document.getElementById('setup');
  const history = document.querySelector('section');
  const list = history.querySelector('ul');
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

  function render(rows) {
    list.replaceChildren();
    const seen = new Set();
    for (const row of rows) {
      const { email, sent, status, id } = row;
      const item = document.createElement('li');
      const address = document.createElement('div');
      address.textContent = email;
      const time = document.createElement('time');
      time.dateTime = new Date(sent).toISOString();
      time.textContent = 'Sent ' + dates.format(sent);
      address.append(time);
      const state = document.createElement('span');
      state.className = 'state ' + status;
      state.textContent = status[0].toUpperCase() + status.slice(1);
      item.append(address, state);

      const actions = document.createElement('div');
      actions.className = 'actions';
      function button(label, data, prompt) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = label;
        button.className = data.action;
        button.setAttribute('aria-label', label + ' for ' + email);
        button.onclick = () => {
          if (!busy && confirm(prompt)) change(data, email);
        };
        actions.append(button);
      }
      if (status !== 'accepted' && !seen.has(email.toLowerCase())) {
        const prompt = status === 'pending' ? 'Cancel the current link and send a new invitation to ' : 'Send a new invitation to ';
        button('Send again', { action: 'resend', id, status }, prompt + email + '?');
      }
      if (status === 'pending') button('Cancel', { action: 'cancel', id }, 'Cancel the invitation for ' + email + '? The link will stop working.');
      if (actions.childElementCount) item.append(actions);
      seen.add(email.toLowerCase());
      list.append(item);
    }
  }

  async function read() {
    load.textContent = 'Loading invitations…';
    try {
      const response = await request(endpoint);
      const data = await response.json();
      if (!response.ok) {
        list.replaceChildren();
        load.textContent = data.error || 'Couldn’t load invitations. Try Refresh.';
        return;
      }
      if (data.unavailable) {
        form.hidden = history.hidden = true;
        setup.textContent = data.unavailable;
        setup.hidden = false;
        return;
      }
      render(data.invitations);
      load.textContent = data.invitations.length ? '' : 'No invitations yet.';
    } catch {
      list.replaceChildren();
      load.textContent = 'Couldn’t load invitations. Try Refresh.';
    }
  }

  async function change(data, address) {
    lock(true);
    email.readOnly = true;
    const cancel = data.action === 'cancel';
    let reload = true;
    message(cancel ? 'Cancelling invitation…' : 'Sending invitation…');
    try {
      const response = await request(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
      });
      const body = await response.json();
      if (response.ok && (cancel ? body.cancelled : body.sent)) {
        message((cancel ? 'Invitation cancelled for ' : 'Invitation sent to ') + address + '.');
        if (data.action === 'send') email.value = '';
      } else {
        // A partial replacement or lost reply can change the list even on failure.
        reload = body.refresh;
        message(body.error || body.unavailable || 'Check the invitation list before trying again.', true);
      }
    } catch {
      message('Reply lost. Check the list before trying again.', true);
    }
    if (list.contains(document.activeElement)) result.focus();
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
