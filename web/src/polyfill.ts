// The Stellar SDK and the shared client modules use Buffer; provide it in the browser.
import { Buffer } from 'buffer';
(globalThis as any).Buffer = (globalThis as any).Buffer || Buffer;
