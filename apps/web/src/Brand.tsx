import wordmark from './assets/dualstate-wordmark.jpg';

export function Brand() {
  return <img className="brand-wordmark" src={wordmark} width={1280} height={426} alt="DUALSTATE" />;
}

export function Startup() {
  return <div className="startup" role="status">
    <Brand />
    <div className="startup-progress" aria-hidden="true" />
    <p>Loading workspace…</p>
  </div>;
}
