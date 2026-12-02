import { parentPort, workerData } from 'node:worker_threads';
import { analyze } from './impact.ts';

parentPort?.postMessage({ type: 'impact', report: analyze(workerData.before, workerData.after, workerData.changed) });
