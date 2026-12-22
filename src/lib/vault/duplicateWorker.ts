import { scanDuplicates } from "./findDuplicates";

self.onmessage = (event: MessageEvent<Parameters<typeof scanDuplicates>[0]>) => {
  self.postMessage(scanDuplicates(event.data));
};
