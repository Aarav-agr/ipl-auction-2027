// A slow, countable, breakable network between one simulated phone and the database emulator.
import net from 'node:net';
export function link({ target, latency = 60, jitter = 30 }) {
  const st = { up: 0, down: 0, latency, jitter, cut: false, socks: new Set() };
  const delayed = (from, to, key) => {
    let at = 0; // keeps bytes in order
    from.on('data', (b) => {
      st[key] += b.length;
      at = Math.max(at, Date.now() + st.latency + Math.random() * st.jitter);
      setTimeout(() => { if (!to.destroyed) to.write(b); }, at - Date.now());
    });
    from.on('close', () => setTimeout(() => to.destroy(), Math.max(0, at - Date.now())));
    from.on('error', () => to.destroy());
  };
  const srv = net.createServer((c) => {
    if (st.cut) return c.destroy();
    const s = net.connect(target, '127.0.0.1');
    st.socks.add(c); c.on('close', () => st.socks.delete(c));
    delayed(c, s, 'up'); delayed(s, c, 'down');
  });
  return new Promise((res) => srv.listen(0, '127.0.0.1', () => res({
    port: srv.address().port, st,
    drop() { st.cut = true; for (const c of st.socks) c.destroy(); },
    restore() { st.cut = false; },
    close() { for (const c of st.socks) c.destroy(); srv.close(); },
  })));
}
