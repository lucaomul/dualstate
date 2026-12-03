import { expect, it } from 'vitest';
import { pipAssets } from './pip-assets';

it('maps the eleven Pip expressions to ten supplied head images and the idle blink', () => {
  expect(Object.keys(pipAssets)).toHaveLength(11);
  expect(new Set(Object.values(pipAssets).map(asset => asset.src)).size).toBe(10);
  expect(pipAssets.idle.src).toBe(pipAssets.happy.src);
  expect(pipAssets.idle.blink).toBe(pipAssets.sleepy.src);
  expect(Object.entries(pipAssets).filter(([, asset]) => asset.blink).map(([mood]) => mood)).toEqual(['idle']);
});
