const directions = {
  ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0],
};

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function region(centerX, centerY, width, height) {
  width = clamp(width, 0.02, 1);
  height = clamp(height, 0.02, 1);
  return {
    x: clamp(centerX - width / 2, 0, 1 - width),
    y: clamp(centerY - height / 2, 0, 1 - height),
    width, height,
  };
}

function describe({ x, y, width, height }) {
  const percent = value => Math.round(value * 100) + '%';
  return 'Selected area starts ' + percent(x) + ' from left, ' + percent(y) + ' from top. '
    + percent(width) + ' wide, ' + percent(height) + ' high.';
}

export function createPhotoFocus(container, onChange, { onAttach } = {}) {
  const image = container.querySelector('img');
  const document = container.ownerDocument;
  const frame = document.createElement('div');
  frame.className = 'photo-frame';
  const mark = document.createElement('span');
  mark.className = 'photo-mark';
  mark.hidden = true;
  container.classList.add('photo-focus');
  container.append(frame);
  frame.append(image, mark);
  function draw(value) {
    mark.hidden = !value;
    if (!value) return;
    mark.style.left = value.x * 100 + '%';
    mark.style.top = value.y * 100 + '%';
    mark.style.width = value.width * 100 + '%';
    mark.style.height = value.height * 100 + '%';
  }
  if (!onChange && !onAttach) {
    return { set(value) {
      draw(value);
      if (value) image.setAttribute('aria-description', describe(value));
      else image.removeAttribute('aria-description');
    } };
  }

  const point = document.createElement('button');
  point.type = 'button';
  point.className = 'photo-point';
  point.ariaLabel = onAttach ? 'Circle a detail' : 'Point to a detail';
  const shortcuts = 'Arrows to move, Shift + arrows to resize.' + (onAttach ? ' Enter to attach.' : '');
  point.setAttribute('aria-description', shortcuts);
  frame.append(point);
  const controls = document.createElement('div');
  controls.className = 'photo-controls';
  const hint = document.createElement('span');
  hint.className = 'photo-hint';
  hint.textContent = 'Tap or drag to point';
  const keys = document.createElement('span');
  keys.className = 'photo-keys';
  keys.textContent = shortcuts;
  const clear = document.createElement('button');
  clear.type = 'button';
  clear.textContent = 'Clear selection';
  clear.hidden = true;
  const status = document.createElement('span');
  status.className = 'sr';
  status.setAttribute('role', 'status');
  const instructions = document.createElement('span');
  instructions.className = 'photo-instructions';
  instructions.append(hint, keys);
  controls.append(clear, instructions, status);
  container.append(controls);

  let selection;
  let drag;
  function set(value) {
    drag = undefined;
    selection = value;
    draw(value);
    clear.hidden = !value;
    status.textContent = value ? describe(value) : '';
  }
  function commit(value) {
    set(value);
    onChange?.(value);
  }
  clear.onclick = () => {
    commit(undefined);
    point.focus();
  };

  function position(event) {
    const bounds = point.getBoundingClientRect();
    return {
      x: clamp((event.clientX - bounds.left) / bounds.width, 0, 1),
      y: clamp((event.clientY - bounds.top) / bounds.height, 0, 1),
    };
  }
  function tap(x, y) {
    if (!onAttach) return region(x, y, 0.16, 0.16);
    // A circle on the displayed image has unequal dimensions in normalized coordinates.
    const { clientWidth: w, clientHeight: h } = point;
    const diameter = Math.max(24, Math.min(w, h) * 0.24);
    return region(x, y, diameter / w, diameter / h);
  }
  function pointerRegion(event) {
    const end = position(event);
    const width = Math.abs(end.x - drag.x);
    const height = Math.abs(end.y - drag.y);
    if (width * point.clientWidth < 6 && height * point.clientHeight < 6) {
      return tap(drag.x, drag.y);
    }
    return region((end.x + drag.x) / 2, (end.y + drag.y) / 2,
      onAttach ? Math.max(width, 14 / point.clientWidth) : width,
      onAttach ? Math.max(height, 14 / point.clientHeight) : height);
  }
  point.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0) return;
    point.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, ...position(event) };
    draw(pointerRegion(event));
  };
  point.onpointermove = event => {
    if (event.pointerId === drag?.id) draw(pointerRegion(event));
  };
  point.onpointerup = event => {
    if (event.pointerId !== drag?.id) return;
    commit(pointerRegion(event));
    onAttach?.(selection);
  };
  point.onlostpointercapture = point.onpointercancel = event => {
    if (event.pointerId === drag?.id) set(selection);
  };

  // Returning to the conversation removes this button before the browser
  // dispatches a synthetic click. Don't let the same tap hit the composer.
  if (onAttach) point.addEventListener('touchend', event => event.preventDefault(), { passive: false });
  point.onclick = event => {
    if (event.detail) return;
    if (!selection) commit(tap(0.5, 0.5));
    onAttach?.(selection);
  };
  point.onkeydown = event => {
    if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return;
    if (event.key === 'Escape' && drag) {
      event.preventDefault();
      event.stopPropagation();
      set(selection);
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      commit(undefined);
    } else if (directions[event.key]) {
      event.preventDefault();
      const [horizontal, vertical] = directions[event.key];
      const { x, y, width, height } = selection || tap(0.5, 0.5);
      const dx = horizontal * 0.02;
      const dy = vertical * 0.02;
      commit(event.shiftKey
        ? region(x + width / 2, y + height / 2, width + dx, height + dy)
        : region(x + width / 2 + dx, y + height / 2 + dy, width, height));
    }
  };
  return { set };
}
