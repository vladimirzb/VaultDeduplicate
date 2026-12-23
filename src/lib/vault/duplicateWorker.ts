import { scanDuplicates } from "./findDuplicates.ts";

self.onmessage = (event: MessageEvent<Parameters<typeof scanDuplicates>[0]>) => {
  self.postMessage(scanDuplicates(event.data));
};
