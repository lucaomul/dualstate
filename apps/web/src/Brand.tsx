import wordmark from './assets/dualstate-wordmark.png';

export function Brand() {
  return <img className="brand-wordmark" src={wordmark} width={1380} height={72} alt="DUALSTATE" />;
}

export function Startup() {
  return <div className="startup" role="status">
    <Brand />
    <div className="startup-progress" aria-hidden="true" />
    <p>Loading workspace…</p>
  </div>;
}
