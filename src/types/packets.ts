export type PacketKind = 'boot' | 'phys' | 'fsr' | 'imu' | 'hb';

export interface BootPacket {
  k: 'boot';
  mac: string;
  fw: number;
  ch: number;
}

export interface PhysPacket {
  k: 'phys';
  seq: number;
  ts: number;        // microseconds, master clock
  rx: number;        // master receive time (diagnostics)
  rssi: number;
  i0: number;        // first PPG sample index
  g0: number;        // first GSR sample index
  pd: number;        // PPG data present flag
  gd: number;        // GSR data present flag
  hr: number;        // on-device quick BPM
  to: number;        // skin temp °C
  ta: number;        // ambient temp °C
  ms: number;        // temp update counter (deduplicate)
  vb: number;        // battery voltage
  ir: number[];      // raw IR PPG, 18-bit, up to 16 samples
  red: number[];     // raw Red PPG, 18-bit
  gsr: number[];     // raw GSR, 0.1 mV units, up to 16 samples
}

export interface FsrPacket {
  k: 'fsr';
  seq: number;
  ts: number;
  rx: number;
  rssi: number;
  i0: number;        // first sample index
  d: number;
  f: [number, number, number, number][];  // up to 24 rows, [ch1,ch2,ch3,ch4] in 0.1 mV
}

export interface ImuPacket {
  k: 'imu';
  seq: number;
  ts: number;
  rx: number;
  rssi: number;
  i0: number;        // first sample index
  d: number;         // cumulative dropped samples / failed reads
  a: [number, number, number, number, number, number][]; // raw ax,ay,az,gx,gy,gz
}

export interface DeviceStats {
  n: number;
  lost: number;
  rssi: number;
  age: number;
}

export interface HbPacket {
  k: 'hb';
  up: number;
  qdrop: number;
  phys: DeviceStats;
  fsr: DeviceStats;
  imu: DeviceStats;
}

export type AnyPacket = BootPacket | PhysPacket | FsrPacket | ImuPacket | HbPacket;

export type ImuAxes = [number, number, number, number, number, number];
export interface ImuSample {
  ts: number;
  axes: ImuAxes; // accel in g, gyro in degrees/second
}

// Parsed/processed types
export interface IBIPoint { ts_us: number; ibi_ms: number; }
export interface HRVWindow {
  t_center_us: number;
  window_s: number;
  hr: number;
  rmssd: number;
  sdnn: number;
  pnn50: number;
  lf_hf?: number;
}
export interface GSRFeatures {
  ts_us: number;
  scl: number;       // µS tonic
  phasic: number;    // µS phasic
  scr_peak: boolean;
}
export interface FatigueState {
  index: number;     // 0–100
  label: 'ALERT' | 'MILD_FATIGUE' | 'DROWSY' | 'CRITICAL' | 'DISTRACTED' | 'NO_DATA';
  source: 'model' | 'none';
}
export interface LinkHealth {
  deviceId: 'phys' | 'fsr' | 'imu';
  pktRate: number;   // packets/s
  lossPercent: number;
  rssi: number;
  ageMss: number;
  seqGaps: number;
  dropped: number;
}
