import type { PipExpression } from '../../../packages/shared/src/pip';
import concerned from './assets/pip/poses/concerned.webp?no-inline';
import curious from './assets/pip/poses/curious.webp?no-inline';
import excited from './assets/pip/poses/excited.webp?no-inline';
import focused from './assets/pip/poses/focused.webp?no-inline';
import happy from './assets/pip/poses/happy.webp?no-inline';
import proud from './assets/pip/poses/proud.webp?no-inline';
import sad from './assets/pip/poses/sad.webp?no-inline';
import sleepy from './assets/pip/poses/sleepy.webp?no-inline';
import thinking from './assets/pip/poses/thinking.webp?no-inline';
import warning from './assets/pip/poses/warning.webp?no-inline';

type PipAsset = { src: string; blink?: string };

export const pipAssets: Readonly<Record<PipExpression, PipAsset>> = {
  idle: { src: happy, blink: sleepy },
  happy: { src: happy },
  focused: { src: focused },
  curious: { src: curious },
  concerned: { src: concerned },
  excited: { src: excited },
  warning: { src: warning },
  sad: { src: sad },
  thinking: { src: thinking },
  proud: { src: proud },
  sleepy: { src: sleepy },
};
