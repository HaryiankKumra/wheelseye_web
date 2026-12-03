import type { PhysPacket, FsrPacket, HbPacket, ImuPacket } from '@/types/packets';

export class DemoSimulator {
  private physSeq = 0;
  private fsrSeq = 0;
  private imuSeq = 0;
  private physI0 = 0;
  private fsrI0 = 0;
  private imuI0 = 0;
  private startUs = Date.now() * 1000;
  private physInterval: ReturnType<typeof setInterval> | null = null;
  private fsrInterval: ReturnType<typeof setInterval> | null = null;
  private imuInterval: ReturnType<typeof setInterval> | null = null;
  private hbInterval: ReturnType<typeof setInterval> | null = null;
  private heartPhase = 0;
  private fatigueCycle = 0;
  private gsrPhase = 0;

  constructor(private onLine: (line: string) => void) {}

  start() {
    // Phys: 10 packets/s, each with 10 samples (100 Hz)
    this.physInterval = setInterval(() => this.emitPhys(), 100);
    // FSR: 5 packets/s, each with 40 samples (200 Hz)
    this.fsrInterval = setInterval(() => this.emitFsr(), 200);
    // IMU: 10 packets/s, each with 10 samples (100 Hz)
    this.imuInterval = setInterval(() => this.emitImu(), 100);
    // HB: every 1 s
    this.hbInterval = setInterval(() => this.emitHb(), 1000);
  }

  stop() {
    if (this.physInterval) clearInterval(this.physInterval);
    if (this.fsrInterval) clearInterval(this.fsrInterval);
    if (this.imuInterval) clearInterval(this.imuInterval);
    if (this.hbInterval) clearInterval(this.hbInterval);
  }

  private nowUs() { return Date.now() * 1000 - this.startUs; }

  private emitPhys() {
    const ts = this.nowUs();
    const count = 10;
    this.fatigueCycle += 0.001;
    const fatigueF = 0.5 + 0.5 * Math.sin(this.fatigueCycle);

    // Realistic PPG: HR drifts 60-80 bpm based on fatigue
    const hr = 72 - fatigueF * 15 + (Math.random() - 0.5) * 2;
    const hrRad = (2 * Math.PI * hr) / 60;
    const ir: number[] = [];
    const red: number[] = [];
    for (let i = 0; i < count; i++) {
      this.heartPhase += hrRad / 100;
      const ppgBase = 100000 + 20000 * Math.sin(this.heartPhase);
      const noise = (Math.random() - 0.5) * 1000;
      ir.push(Math.round(ppgBase + noise));
      red.push(Math.round(ppgBase * 0.95 + noise));
    }

    // GSR: slow fluctuations, 0-500 (0.1 mV units)
    this.gsrPhase += 0.02;
    const gsrBase = 200 + 100 * Math.sin(this.gsrPhase) + fatigueF * 50;
    const gsr: number[] = Array.from({ length: count }, () =>
      Math.round(Math.max(10, gsrBase + (Math.random() - 0.5) * 20))
    );

    const pkt: PhysPacket = {
      k: 'phys',
      seq: this.physSeq++,
      ts,
      rx: ts + 300,
      rssi: -48 + Math.round((Math.random() - 0.5) * 10),
      i0: this.physI0,
      g0: this.physI0,
      pd: 1,
      gd: 1,
      hr: Math.round(hr),
      to: 33.5 + fatigueF * 0.5 + (Math.random() - 0.5) * 0.1,
      ta: 29.8 + (Math.random() - 0.5) * 0.2,
      ms: this.physSeq,
      vb: 3700 + Math.round((Math.random() - 0.5) * 100),
      ir,
      red,
      gsr,
    };
    this.physI0 += count;
    this.onLine(JSON.stringify(pkt));
  }

  private emitFsr() {
    const ts = this.nowUs();
    const count = 40;
    this.fatigueCycle; // already updated

    // Grip: decreases with fatigue
    const baseGrip = 1500 - this.fatigueCycle * 200;
    const rows: [number,number,number,number][] = Array.from({ length: count }, () => [
      Math.max(0, Math.round(baseGrip + (Math.random() - 0.5) * 300)),
      Math.max(0, Math.round(baseGrip * 0.9 + (Math.random() - 0.5) * 200)),
      Math.max(0, Math.round(baseGrip * 1.1 + (Math.random() - 0.5) * 300)),
      Math.max(0, Math.round(baseGrip * 0.85 + (Math.random() - 0.5) * 250)),
    ]);

    const pkt: FsrPacket = {
      k: 'fsr',
      seq: this.fsrSeq++,
      ts,
      rx: ts + 500,
      rssi: -52 + Math.round((Math.random() - 0.5) * 8),
      i0: this.fsrI0,
      d: 0,
      f: rows,
    };
    this.fsrI0 += count;
    this.onLine(JSON.stringify(pkt));
  }

  private emitImu() {
    const ts = this.nowUs();
    const count = 10;
    const samples: ImuPacket['a'] = Array.from({ length: count }, (_, i) => {
      const time = (this.imuI0 + i) / 100;
      const yawRate = 12 * Math.sin(time * 0.4);
      return [
        Math.round(Math.sin(time * 0.5) * 0.02 * 8192),
        Math.round(Math.cos(time * 0.4) * 0.02 * 8192),
        Math.round(8192 + Math.sin(time * 0.3) * 0.01 * 8192),
        Math.round(Math.sin(time * 0.2) * 0.5 * 65.5),
        Math.round(Math.cos(time * 0.25) * 0.5 * 65.5),
        Math.round(yawRate * 65.5),
      ];
    });

    const pkt: ImuPacket = {
      k: 'imu',
      seq: this.imuSeq++,
      ts,
      rx: ts + 300,
      rssi: -50 + Math.round((Math.random() - 0.5) * 8),
      i0: this.imuI0,
      d: 0,
      a: samples,
    };
    this.imuI0 += count;
    this.onLine(JSON.stringify(pkt));
  }

  private emitHb() {
    const pkt: HbPacket = {
      k: 'hb',
      up: this.nowUs() / 1000,
      qdrop: 0,
      phys: { n: this.physSeq, lost: 0, rssi: -48, age: 40 },
      fsr: { n: this.fsrSeq, lost: 0, rssi: -52, age: 35 },
      imu: { n: this.imuSeq, lost: 0, rssi: -50, age: 30 },
    };
    this.onLine(JSON.stringify(pkt));
  }
}
