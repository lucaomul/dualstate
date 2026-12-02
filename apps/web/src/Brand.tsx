const originals = import.meta.glob('./assets/dualstate-wordmark.{png,jpg,jpeg,webp}', {
  eager: true, import: 'default', query: '?url',
}) as Record<string, string>;
const wordmark = Object.values(originals)[0];

export function Brand() {
  return wordmark ? <img className="brand-wordmark" src={wordmark} alt="DUALSTATE" /> : <span className="brand-text">DUALSTATE</span>;
}

export function Startup() {
  return <div className="startup" role="status">
    <Brand />
    <div className="startup-progress" aria-hidden="true" />
    <p>Loading workspace…</p>
  </div>;
}
