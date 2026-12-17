import type { MdmApi } from '../electron/preload';

declare global {
  interface Window {
    mdmApi: MdmApi;
  }
}

export {};
