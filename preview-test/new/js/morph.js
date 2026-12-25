// Redraws a view by changing only what is different, so a button stays the same button while a
// finger is on it, the keyboard stays open, and scroll positions and open sections survive.
//
// data-rk="x": when x changes, the element is replaced instead of patched (restarts animations).
const keyOf = (n) => (n.nodeType === 1 ? n.id || n.getAttribute('data-k') || n.getAttribute('data-key') || '' : '');
const same = (a, b) => a.nodeType === b.nodeType && a.nodeName === b.nodeName && keyOf(a) === keyOf(b)
  && (a.nodeType !== 1 || (a.getAttribute('data-rk') === b.getAttribute('data-rk') && a.getAttribute('type') === b.getAttribute('type')));

function attrs(a, b) {
  for (const { name, value } of [...b.attributes]) {
    if (name === 'open' && a.nodeName === 'DETAILS') continue;
    if (a.getAttribute(name) !== value) a.setAttribute(name, value);
  }
  for (const { name } of [...a.attributes]) {
    if (name === 'open' && a.nodeName === 'DETAILS') continue;
    if (!b.hasAttribute(name)) a.removeAttribute(name);
  }
}

function patch(a, b) {
  if (a.nodeType !== 1) { if (a.nodeValue !== b.nodeValue) a.nodeValue = b.nodeValue; return; }
  if (b.hasAttribute('data-same')) return; // the app says nothing in here changed
  attrs(a, b);
  if (a.nodeName === 'DETAILS') {
    // Only open or close it when the app asks for a change; otherwise leave it as the person left it.
    const want = b.hasAttribute('open'), had = a._open ?? a.hasAttribute('open');
    if (want !== had) a.open = want;
    a._open = want;
  }
  const isField = a.nodeName === 'INPUT' || a.nodeName === 'SELECT' || a.nodeName === 'TEXTAREA';
  const val = a.nodeName === 'SELECT' ? a.value : null;
  children(a, b);
  if (a.nodeName === 'SELECT') {
    const next = a.classList.contains('keep') ? val : b.value;
    if (a.value !== next && [...a.options].some((o) => o.value === next)) a.value = next;
  } else if (isField && a.type !== 'checkbox' && a.type !== 'radio' && !a.classList.contains('keep') && a.ownerDocument.activeElement !== a) {
    if (a.value !== b.value) a.value = b.value;
  }
}

function children(a, b) {
  const news = [...b.childNodes], keep = new Set(news.map(keyOf).filter(Boolean));
  let cur = a.firstChild;
  for (const nb of news) {
    while (cur && keyOf(cur) && !keep.has(keyOf(cur))) { const next = cur.nextSibling; a.removeChild(cur); cur = next; }
    if (cur && same(cur, nb)) { patch(cur, nb); cur = cur.nextSibling; continue; }
    // The same item further down (something above it went away or moved)?
    let hit = null;
    if (keyOf(nb)) for (let n = cur; n; n = n.nextSibling) if (same(n, nb)) { hit = n; break; }
    if (hit) { a.insertBefore(hit, cur); patch(hit, nb); continue; }
    const el = a.ownerDocument.importNode(nb, true);
    mark(el);
    if (cur && !keyOf(cur) && !keyOf(nb)) { const next = cur.nextSibling; a.replaceChild(el, cur); cur = next; } else a.insertBefore(el, cur);
  }
  while (cur) { const next = cur.nextSibling; a.removeChild(cur); cur = next; }
}
function mark(el) {
  if (el.nodeType !== 1) return;
  if (el.nodeName === 'DETAILS') el._open = el.hasAttribute('open');
  el.querySelectorAll?.('details').forEach((d) => { d._open = d.hasAttribute('open'); });
}

export function morph(root, html) {
  const t = root.ownerDocument.createElement('template');
  t.innerHTML = html;
  children(root, t.content);
}
