export type SerialStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface SerialOptions {
  baudRate?: number;
  onLine: (line: string) => void;
  onStatus: (status: SerialStatus, error?: string) => void;
  onBoot?: (mac: string) => void;
}

export class SerialManager {
  private port: SerialPort | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private running = false;
  private readLoopPromise: Promise<void> | null = null;
  private opts: SerialOptions;
  private decoder = new TextDecoder();
  private buf = '';
  private baudRate = 921600;

  constructor(opts: SerialOptions) {
    this.opts = opts;
    if (opts.baudRate) this.baudRate = opts.baudRate;
  }

  static isSupported(): boolean {
    return typeof navigator !== 'undefined' && 'serial' in navigator;
  }

  async connect(baudRate = this.baudRate): Promise<void> {
    this.baudRate = baudRate;
    if (!SerialManager.isSupported()) {
      this.opts.onStatus('error', 'Web Serial API not supported. Use Chrome/Edge.');
      return;
    }
    try {
      this.opts.onStatus('connecting');
      const port = await navigator.serial.requestPort();
      await port.open({ baudRate });
      // Assert DTR (keep RTS low) so native USB-CDC ESP32 boards transmit without resetting
      try {
        await (port as unknown as { setSignals?: (s: { dataTerminalReady?: boolean; requestToSend?: boolean }) => Promise<void> })
          .setSignals?.({ dataTerminalReady: true, requestToSend: false });
      } catch {
        // Ignore on adapters that do not expose flow-control signals
      }
      this.port = port;
      this.opts.onStatus('connected');
      this.running = true;
      this.readLoopPromise = this.readLoop();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to connect';
      this.opts.onStatus('error', msg);
    }
  }

  private async readLoop(): Promise<void> {
    while (this.running && this.port?.readable) {
      try {
        this.reader = this.port.readable.getReader();
        while (this.running) {
          const { value, done } = await this.reader.read();
          if (done) break;
          this.buf += this.decoder.decode(value, { stream: true });
          const lines = this.buf.split('\n');
          this.buf = lines.pop() ?? '';
          for (const line of lines) {
            const trimmed = line.trim();
            if (trimmed) this.opts.onLine(trimmed);
          }
        }
      } catch (err: unknown) {
        if (this.running) {
          const msg = err instanceof Error ? err.message : 'Read error';
          this.opts.onStatus('error', `Read error: ${msg}`);
          await this.tryReconnect();
        }
      } finally {
        try {
          this.reader?.releaseLock();
        } catch {
          // ignore if already released
        }
        this.reader = null;
      }
    }
  }

  private async tryReconnect(maxAttempts = 5): Promise<void> {
    for (let i = 0; i < maxAttempts; i++) {
      if (!this.running) return;
      this.opts.onStatus('connecting', `Reconnecting (${i + 1}/${maxAttempts})...`);
      await new Promise((r) => setTimeout(r, 1000 * (i + 1)));
      try {
        if (this.port && !this.port.readable) {
          await this.port.open({ baudRate: this.baudRate });
        }
        if (this.port?.readable) {
          this.opts.onStatus('connected');
          return;
        }
      } catch {
        // continue retry
      }
    }
    this.running = false;
    this.opts.onStatus('error', 'Failed to reconnect after 5 attempts');
  }

  async disconnect(): Promise<void> {
    this.running = false;
    try {
      await this.reader?.cancel();
    } catch {
      // ignore
    }
    if (this.readLoopPromise) {
      try {
        await this.readLoopPromise;
      } catch {
        // ignore
      }
      this.readLoopPromise = null;
    }
    try {
      await this.port?.close();
    } catch {
      // ignore
    }
    this.port = null;
    this.buf = '';
    this.opts.onStatus('disconnected');
  }
}
