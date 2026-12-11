import { parentPort, workerData } from "node:worker_threads";
import { processVault } from "./crypto.js";

parentPort!.postMessage(processVault(workerData));
