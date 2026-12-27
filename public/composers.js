// CSS owns the minimum and maximum heights in both sizing paths.
const remeasure = new WeakMap();

export function watchComposer(field) {
  if (window.CSS.supports('field-sizing', 'content')) return;
  function fit() {
    if (!field.offsetWidth) return; // Hidden drafts are measured when they become visible.
    const scrollTop = field.scrollTop;
    field.style.height = 'auto';
    const borders = field.offsetHeight - field.clientHeight;
    field.style.height = (field.scrollHeight + borders) + 'px';
    field.scrollTop = scrollTop;
  }
  remeasure.set(field, fit);
  field.addEventListener('input', fit);
  let lastWidth;
  new ResizeObserver(() => {
    const width = field.offsetWidth;
    if (width !== lastWidth) {
      lastWidth = width;
      fit();
    }
  }).observe(field);
}

export function setComposerValue(field, value) {
  if (field.value === value) return;
  field.value = value;
  remeasure.get(field)?.();
}

export function sendOnEnter(event) {
  if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229 ||
      event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
  event.preventDefault();
  if (!event.repeat) event.currentTarget.form.requestSubmit();
}

// A phone keyboard can cover the layout viewport while shrinking only the visual viewport.
export function followKeyboardViewport() {
  const view = window.visualViewport;
  if (!view) return;
  function update() {
    const style = document.documentElement.style;
    style.setProperty('--visible-top', view.offsetTop + 'px');
    style.setProperty('--visible-height', view.height + 'px');
    style.setProperty('--covered-bottom', Math.max(0, window.innerHeight - view.height - view.offsetTop) + 'px');
  }
  view.addEventListener('resize', update);
  view.addEventListener('scroll', update);
  update();
}
