import { parentPort, workerData } from 'node:worker_threads';
import { analyze } from './impact.ts';

parentPort?.postMessage(analyze(workerData.before, workerData.after, workerData.changed));
