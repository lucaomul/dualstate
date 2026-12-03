import { useState } from 'react';
import type { PipExpression } from '../../../packages/shared/src/pip';
import { pipAssets } from './pip-assets';

type Props = { expression: PipExpression; reduced: boolean };

function PipPose({ expression, reduced }: Props) {
  const { src, blink } = pipAssets[expression];
  const [unavailable, setUnavailable] = useState(false);
  const [blinkReady, setBlinkReady] = useState(false);

  return <span className="pip-character" data-expression={expression} aria-hidden="true">
    {unavailable ? <span className="pip-text-avatar">Pip</span> :
      <span className="pip-character-pose" data-blinking={Boolean(blink && !reduced && blinkReady)}>
        <img className="pip-character-image" src={src} alt="" width={260} height={260} decoding="async"
          onError={() => setUnavailable(true)} />
        {blink && !reduced && <img className="pip-character-blink" src={blink} alt="" width={260} height={260}
          decoding="async" onLoad={() => setBlinkReady(true)} />}
      </span>}
  </span>;
}

export function PipCharacter({ expression, reduced }: Props) {
  return <span className="pip-portrait" data-reduced={reduced}>
    <PipPose key={expression} expression={expression} reduced={reduced} />
  </span>;
}
