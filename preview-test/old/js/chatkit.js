// Chat extras: emoji picker lists, built-in cricket stickers, and GIFs from GIPHY.
// Messages only ever store a sticker id from this file or a GIPHY id; the picture is
// built here from that id, so nobody can put a link or HTML of their own in the chat.

export const EMOJI = {
  Faces: '😀 😃 😄 😁 😆 😅 🤣 😂 🙂 😉 😊 😇 🥰 😍 🤩 😘 😋 😛 😜 🤪 😝 🤑 🤗 🤭 🤫 🤔 🤐 🤨 😐 😑 😶 😏 😒 🙄 😬 😮‍💨 🤥 😌 😔 😪 🤤 😴 😷 🤒 🤕 🤢 🤮 🥵 🥶 🥴 😵 🤯 🤠 🥳 😎 🤓 🧐 😕 😟 🙁 😮 😯 😲 😳 🥺 😦 😧 😨 😰 😥 😢 😭 😱 😖 😣 😞 😓 😩 😫 🥱 😤 😡 😠 🤬 😈 💀 🤡 👻 🙈 🙉 🙊'.split(' '),
  Cricket: '🏏 🏆 🥇 🥈 🥉 🎯 🏟️ 🧢 🧤 ⚾ 🔴 🟡 💸 💰 🤑 🪙 📈 📉 ⏱️ 🔨 📣 🚨 🧊 🔥 💥 ⚡ 🌧️ ☔ 🌙 ☀️ 🦆 🦁 🐐 👑 🎉 🎊 🍿 🧃 ☕'.split(' '),
  Hands: '👍 👎 👏 🙌 👐 🤲 🙏 🤝 👊 ✊ 🤛 🤜 🤞 ✌️ 🤟 🤘 👌 🤌 🤏 👈 👉 👆 👇 ☝️ ✋ 🤚 🖐️ 🖖 👋 🤙 💪 🫡 🫶'.split(' '),
  Hearts: '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 ❤️‍🔥 💕 💞 💓 💗 💖 💘 💯 ✅ ❌ ⭕ ❗ ❓ ‼️ ⁉️ 💤 💢 💬 👀'.split(' '),
  Food: '🍕 🍔 🍟 🌭 🥪 🌮 🍿 🍩 🍪 🎂 🍰 🧁 🍫 🍬 🍦 🥤 🧋 🍺 🍻 🥂 🍾 ☕ 🍵 🥭 🍌 🍉 🌶️ 🍛 🍜 🍗'.split(' '),
};

// A message that is only one to three emoji shows large, like on a phone.
const EMOJI_ONLY = /^(?:\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic}|\p{Emoji_Modifier})*\s*){1,3}$/u;
export const bigEmoji = (text) => EMOJI_ONLY.test(String(text || '').trim());

// ---------- stickers ----------
const ink = '#1b1812', paper = '#fbf6ea', red = '#b3232b', green = '#1d6a43', gold = '#b9892b';
const word = (t, y = 96, size = 26, fill = ink) => `<text x="60" y="${y}" text-anchor="middle" font-family="Zilla Slab,Rockwell,Georgia,serif" font-weight="800" font-size="${size}" fill="${fill}">${t}</text>`;
const ball = (x, y, r = 13) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${red}" stroke="${ink}" stroke-width="2.5"/><path d="M${x - r * 0.55} ${y - r * 0.8}q${r * 0.45} ${r * 0.8} 0 ${r * 1.6}M${x + r * 0.55} ${y - r * 0.8}q${-r * 0.45} ${r * 0.8} 0 ${r * 1.6}" stroke="${paper}" stroke-width="1.6" fill="none" stroke-dasharray="2 2"/>`;
const stumps = (x, y, h = 46, tilt = 0) => `<g transform="rotate(${tilt} ${x} ${y + h})" stroke="${ink}" stroke-width="2"><rect x="${x - 16}" y="${y}" width="6" height="${h}" fill="${gold}"/><rect x="${x - 3}" y="${y}" width="6" height="${h}" fill="${gold}"/><rect x="${x + 10}" y="${y}" width="6" height="${h}" fill="${gold}"/></g>`;
const card = (inner, bg = paper, rot = -3) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><g transform="rotate(${rot} 60 60)"><rect x="6" y="8" width="108" height="104" rx="12" fill="${bg}" stroke="${ink}" stroke-width="3.5"/>${inner}</g></svg>`;
const stamp = (t, color, size = 24) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><g transform="rotate(-12 60 60)"><rect x="8" y="34" width="104" height="52" rx="6" fill="none" stroke="${color}" stroke-width="5"/><rect x="14" y="40" width="92" height="40" rx="3" fill="none" stroke="${color}" stroke-width="1.8"/>${word(t, 70, size, color)}</g></svg>`;

export const STICKERS = {
  six: { label: 'Six!', svg: card(`${ball(84, 34)}<path d="M28 58q22-42 46-26" stroke="${ink}" stroke-width="2.5" fill="none" stroke-dasharray="4 4"/>${word('SIX!', 96, 38, green)}`, '#e6f2e8', -4) },
  four: { label: 'Four', svg: card(`<path d="M14 70q46-22 92 0" stroke="${ink}" stroke-width="3" fill="none" stroke-dasharray="7 5"/>${ball(60, 44, 11)}${word('FOUR', 100, 32)}`, paper, 3) },
  out: { label: 'Out!', svg: card(`<rect x="52" y="18" width="16" height="44" rx="8" fill="${paper}" stroke="${ink}" stroke-width="3"/><path d="M38 56h44v18q0 10-10 10H48q-10 0-10-10z" fill="${paper}" stroke="${ink}" stroke-width="3"/>${word('OUT!', 106, 26, red)}`, '#fde9e6', -3) },
  howzat: { label: 'Howzat?', svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><path d="M10 22h100q6 0 6 6v50q0 6-6 6H48l-20 22 4-22H10q-6 0-6-6V28q0-6 6-6z" fill="${gold}" stroke="${ink}" stroke-width="3.5"/>${word('HOWZAT?', 64, 21, ink)}</svg>` },
  bowled: { label: 'Bowled', svg: card(`${stumps(60, 34, 44, 0)}<rect x="30" y="20" width="18" height="5" rx="2" fill="${gold}" stroke="${ink}" stroke-width="1.8" transform="rotate(-30 39 22)"/><rect x="70" y="16" width="18" height="5" rx="2" fill="${gold}" stroke="${ink}" stroke-width="1.8" transform="rotate(25 79 18)"/>${ball(26, 70, 8)}${word('BOWLED', 104, 20)}`, paper, 2) },
  duck: { label: 'Duck', svg: card(`<ellipse cx="58" cy="62" rx="30" ry="20" fill="#f2c94c" stroke="${ink}" stroke-width="3"/><circle cx="80" cy="38" r="14" fill="#f2c94c" stroke="${ink}" stroke-width="3"/><circle cx="84" cy="35" r="2.5" fill="${ink}"/><path d="M93 40l12 3-12 4z" fill="#e8892b" stroke="${ink}" stroke-width="2"/>${word('0 (1)', 104, 22, red)}`, '#fff7df', -2) },
  ton: { label: 'Hundred', svg: card(`<rect x="72" y="14" width="12" height="62" rx="5" fill="#e7c98f" stroke="${ink}" stroke-width="3" transform="rotate(18 78 45)"/>${word('100', 72, 44, green)}${word('TON UP', 102, 18)}`, '#e6f2e8', 3) },
  sold: { label: 'Sold', svg: stamp('SOLD!', red, 30) },
  steal: { label: 'What a steal', svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><g transform="rotate(-8 60 60)"><path d="M14 36h70l26 24-26 24H14q-6 0-6-6V42q0-6 6-6z" fill="#e6f2e8" stroke="${ink}" stroke-width="3.5"/><circle cx="92" cy="60" r="5" fill="${paper}" stroke="${ink}" stroke-width="2.5"/>${word('STEAL!', 68, 24, green)}</g></svg>` },
  overpaid: { label: 'Overpaid', svg: stamp('OVERPAID', red, 19) },
  dropped: { label: 'Dropped it', svg: card(`<path d="M30 60q0-18 14-18v14M90 60q0-18-14-18v14" stroke="${ink}" stroke-width="3" fill="${paper}"/><path d="M26 60h68v8q0 12-12 12H38q-12 0-12-12z" fill="${paper}" stroke="${ink}" stroke-width="3"/>${ball(60, 30, 10)}<path d="M60 44v10" stroke="${ink}" stroke-width="2" stroke-dasharray="3 3"/>${word('DROPPED', 104, 20, red)}`, paper, -2) },
  cup: { label: 'Champions', svg: card(`<path d="M40 22h40v18q0 20-20 22-20-2-20-22z" fill="${gold}" stroke="${ink}" stroke-width="3"/><path d="M40 28H28q0 16 14 16M80 28h12q0 16-14 16" stroke="${ink}" stroke-width="3" fill="none"/><rect x="54" y="62" width="12" height="12" fill="${gold}" stroke="${ink}" stroke-width="2.5"/><rect x="44" y="74" width="32" height="8" rx="2" fill="${ink}"/>${word('CHAMPS', 104, 20)}`, '#fff7df', 2) },
};
export const STICKER_RE = /^[a-z0-9]{2,16}$/;
export const stickerSvg = (id) => (Object.hasOwn(STICKERS, id) ? STICKERS[id].svg : null);
export const stickerSrc = (id) => { const s = stickerSvg(id); return s ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(s)}` : null; };

// ---------- GIFs (GIPHY) ----------
// A GIPHY id is letters and digits only; the picture always comes from GIPHY's own server.
export const GIF_RE = /^[A-Za-z0-9]{5,40}$/;
export const GIF_KEY_RE = /^[A-Za-z0-9]{16,64}$/;
export const gifSrc = (id, still = false) => (GIF_RE.test(id || '') ? `https://media.giphy.com/media/${id}/${still ? '200w_s.gif' : '200w.webp'}` : null);

// Search (or trending, with no words). Returns [{ id, w, h, title }].
export async function searchGifs(key, q, fetcher = fetch) {
  if (!GIF_KEY_RE.test(key || '')) throw new Error('GIFs are off in this league');
  const base = 'https://api.giphy.com/v1/gifs/';
  const qs = new URLSearchParams({ api_key: key, limit: '24', rating: 'pg-13', bundle: 'messaging_non_clips' });
  let url = `${base}trending?${qs}`;
  if (q && q.trim()) { qs.set('q', q.trim().slice(0, 50)); url = `${base}search?${qs}`; }
  const res = await fetcher(url);
  if (!res.ok) throw new Error(res.status === 429 ? 'GIF search is busy, try again in a bit' : res.status === 401 || res.status === 403 ? 'The GIF key isn\'t working' : 'GIF search failed');
  const body = await res.json();
  return (body.data || []).filter((g) => GIF_RE.test(g.id || '')).map((g) => ({
    id: g.id, title: String(g.title || '').slice(0, 60),
    w: Number(g.images?.fixed_width?.width) || 200, h: Number(g.images?.fixed_width?.height) || 150,
  }));
}
