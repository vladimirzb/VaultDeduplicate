import { scanDuplicates, type DetectionMode } from "./findDuplicates.ts";

type ScanRequest = { buckets: Parameters<typeof scanDuplicates>[0]; mode: DetectionMode };

self.onmessage = ({ data }: MessageEvent<ScanRequest>) => {
  self.postMessage(scanDuplicates(data.buckets, data.mode));
};
