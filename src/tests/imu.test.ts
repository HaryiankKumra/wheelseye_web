import { describe, expect, it } from 'vitest';
import { convertRawImuAxes, computePlaneTiltDeg } from '../lib/imu';
import { normalizeChannelGrip, windowedMean } from '../lib/grip';
import { decimateAligned, toRelativeSeconds } from '../lib/chartUtils';
import { parseLine } from '../lib/parser';
import { useStore } from '../store/useStore';

describe('convertRawImuAxes', () => {
  it('converts raw MPU6050 counts to g and degrees per second', () => {
    expect(convertRawImuAxes([8192, -8192, 4096, 65.5, -65.5, 32.75]))
      .toEqual([1, -1, 0.5, 1, -1, 0.5]);
  });
});

describe('IMU calibration and capture', () => {
  it('only buffers samples after calibration and removes gyro bias from steering angle', () => {
    const store = useStore.getState();
    store.startImuCalibration();
    store.pushBatch({
      imuSamples: Array.from({ length: 500 }, (_, i) => ({
        ts: i * 10_000,
        axes: [0, 0, 1, 0.5, -0.25, 2] as [number, number, number, number, number, number],
      })),
    });

    expect(useStore.getState().imuRings[0].length).toBe(0);
    expect(useStore.getState().finishImuCalibration()).toBe(true);

    useStore.getState().pushBatch({
      imuSamples: Array.from({ length: 30 }, (_, i) => ({
        ts: 1_000_000 + i * 10_000,
        axes: [0, 0, 1, 0, 0, 8] as [number, number, number, number, number, number],
      })),
    });

    const state = useStore.getState();
    expect(state.imuRings[0].length).toBe(30);
    expect(state.imuCalibration.gyroBias).toEqual([0.5, -0.25, 2]);
    expect(state.imuCalibration.steeringAngle).toBeLessThan(0);

    state.centerSteeringWheel();
    expect(useStore.getState().imuCalibration.steeringAngle).toBe(0);

    useStore.getState().setSteeringSign(1);
    useStore.getState().pushBatch({
      imuSamples: Array.from({ length: 30 }, (_, i) => ({
        ts: 1_300_000 + i * 10_000,
        axes: [0, 0, 1, 0, 0, 8] as [number, number, number, number, number, number],
      })),
    });
    expect(useStore.getState().imuCalibration.steeringAngle).toBeGreaterThan(0);
  });

  it('reports an error when the calibration window has too few samples', () => {
    const store = useStore.getState();
    store.startImuCalibration();
    store.pushBatch({
      imuSamples: [{ ts: 0, axes: [0, 0, 1, 0, 0, 0] }],
    });

    expect(useStore.getState().finishImuCalibration()).toBe(false);
    expect(useStore.getState().imuCalibration.status).toBe('error');
    expect(useStore.getState().imuCalibration.error).toContain('at least 500');
  });

  it('integrates the selected gyro axis and keeps preview samples before calibration', () => {
    const store = useStore.getState();
    store.resetSession();
    store.setSteeringAxis(0);
    store.setSteeringSign(-1);
    store.startImuCalibration();
    store.pushBatch({
      imuSamples: Array.from({ length: 500 }, (_, i) => ({
        ts: i * 10_000,
        axes: [0, 0, 1, 0, 0, 0] as [number, number, number, number, number, number],
      })),
    });

    expect(useStore.getState().imuPreviewRings[0].length).toBe(500);
    expect(useStore.getState().imuRings[0].length).toBe(0);
    expect(useStore.getState().finishImuCalibration()).toBe(true);

    useStore.getState().pushBatch({
      imuSamples: Array.from({ length: 30 }, (_, i) => ({
        ts: 5_000_000 + i * 10_000,
        axes: [0, 0, 1, 4, 0, 0] as [number, number, number, number, number, number],
      })),
    });
    expect(useStore.getState().imuCalibration.steeringAngle).toBeLessThan(0);
  });
});

describe('FSR baseline', () => {
  it('subtracts the hands-off baseline from subsequent grip readings', () => {
    const store = useStore.getState();
    store.resetSession();
    store.pushBatch({
      fsrSamples: Array.from({ length: 20 }, (_, i) => ({
        ts: i * 5_000,
        ch: [1000, 2000, 3000, 4000] as [number, number, number, number],
      })),
    });

    expect(useStore.getState().calibrateFsrBaseline()).toBe(true);
    useStore.getState().pushBatch({
      fsrSamples: [{
        ts: 100_000,
        ch: [1250, 2500, 3750, 5000],
      }],
    });

    expect(useStore.getState().fsrRings.map(ring => ring.val.last(1)[0]))
      .toEqual([250, 500, 750, 1000]);
  });
});

describe('Temperature and IMU packet tracking', () => {
  it('stores deduplicated temperature samples and updates lastImuPacketAt', () => {
    const store = useStore.getState();
    store.resetSession();

    store.pushBatch({
      tempSamples: [{ ts: 1_000_000, v: 33.4 }],
      imuSamples: [{ ts: 1_000_000, axes: [0, 0, 1, 0, 0, 5] }],
    });

    const next = useStore.getState();
    expect(next.tempRing.length).toBe(1);
    expect(next.tempRing.val.last(1)[0]).toBeCloseTo(33.4, 2);
    expect(next.lastImuPacketAt).toBeGreaterThan(0);
    expect(next.lastFsrPacketAt).toBe(0);
  });

  it('decimates dense chart windows while preserving relative seconds', () => {
    const ts = Float64Array.from({ length: 3000 }, (_, i) => i * 10_000);
    const val = Float64Array.from({ length: 3000 }, (_, i) => i);
    const rel = toRelativeSeconds(ts);
    expect(rel[rel.length - 1]).toBe(0);
    expect(rel[0]).toBeCloseTo(-29.99, 2);

    const [dx, dy] = decimateAligned(rel, [val], 500);
    expect(dx.length).toBeLessThanOrEqual(500);
    expect(dy.length).toBe(dx.length);
  });

  it('parses real hardware fsr, imu, phys, and hb packets cleanly', () => {
    const fsrLine = '{"k":"fsr","seq":52,"ts":5524555,"rx":5528537,"rssi":-60,"i0":1040,"d":0,"f":[[2825,2428,1419,1420],[2826,2430,1419,1420]]}';
    const imuLine = '{"k":"imu","seq":52,"ts":5524555,"rx":5531413,"rssi":-60,"i0":521,"d":0,"a":[[7066,-2308,-4158,-300,-108,32]]}';
    const physLine = '{"k":"phys","seq":19115,"ts":5616543,"rx":5620941,"rssi":-74,"i0":200667,"g0":191049,"pd":0,"gd":0,"hr":0,"to":21.45,"ta":22.17,"ms":222,"vb":0,"ir":[17164,17156],"red":[9515,9519],"gsr":[52,52]}';
    const hbLine = '{"k":"hb","up":6000,"qdrop":0,"phys":{"n":59,"lost":0,"rssi":-73,"age":80},"fsr":{"n":57,"lost":0,"rssi":-58,"age":72},"imu":{"n":57,"lost":0,"rssi":-58,"age":68}}';

    const fsr = parseLine(fsrLine);
    const imu = parseLine(imuLine);
    const phys = parseLine(physLine);
    const hb = parseLine(hbLine);

    expect(fsr?.k).toBe('fsr');
    expect(imu?.k).toBe('imu');
    expect(phys?.k).toBe('phys');
    expect(hb?.k).toBe('hb');

    if (imu?.k === 'imu') {
      const converted = convertRawImuAxes(imu.a[0]);
      expect(converted[0]).toBeCloseTo(7066 / 8192, 4);
      expect(converted[3]).toBeCloseTo(-300 / 65.5, 4);
    }
  });

  it('keeps fsrBaseline idempotent across repeated zeros and normalizes per sensor with tape preload', () => {
    const store = useStore.getState();
    store.resetSession();

    // Simulate uneven taped resting preloads like real hardware: [2825, 2428, 1419, 1420]
    store.pushBatch({
      fsrSamples: Array.from({ length: 50 }, (_, i) => ({
        ts: i * 5_000,
        ch: [2825, 2428, 1419, 1420] as [number, number, number, number],
      })),
    });

    expect(useStore.getState().calibrateFsrBaseline()).toBe(true);
    expect(useStore.getState().calibrateFsrBaseline()).toBe(true);
    expect(useStore.getState().fsrBaseline).toEqual([2825, 2428, 1419, 1420]);

    // Press channel 0 by +300 and channel 2 by +300 -> both should normalize equally
    useStore.getState().pushBatch({
      fsrSamples: Array.from({ length: 50 }, (_, i) => ({
        ts: 300_000 + i * 5_000,
        ch: [3125, 2428, 1719, 1420] as [number, number, number, number],
      })),
    });

    const st = useStore.getState();
    const g0 = normalizeChannelGrip(windowedMean(st.fsrRawRings[0].val.last(50), 50), st.fsrBaseline[0], st.fsrSpan[0]);
    const g2 = normalizeChannelGrip(windowedMean(st.fsrRawRings[2].val.last(50), 50), st.fsrBaseline[2], st.fsrSpan[2]);
    expect(g0.percent).toBeCloseTo(100, 0);
    expect(g2.percent).toBeCloseTo(100, 0);

    st.resetFsrBaseline();
    expect(useStore.getState().fsrBaseline).toEqual([0, 0, 0, 0]);
  });

  it('tracks game steering angle via tilt+gyro fusion when IMU moves clockwise/counter-clockwise', () => {
    const store = useStore.getState();
    store.resetSession();
    store.setSteeringAxis(2);
    store.setSteeringSign(1);

    // Upright initial pose (ax=1g, ay=0g, az=0g)
    store.pushBatch({
      imuSamples: Array.from({ length: 10 }, (_, i) => ({
        ts: (i + 1) * 10_000,
        axes: [1, 0, 0, 0, 0, 0] as [number, number, number, number, number, number],
      })),
    });
    expect(computePlaneTiltDeg([1, 0, 0, 0, 0, 0], 2)).toBeCloseTo(0, 1);

    // Rotate 45 degrees in wheel plane
    const s = Math.SQRT1_2;
    store.pushBatch({
      imuSamples: Array.from({ length: 20 }, (_, i) => ({
        ts: 110_000 + i * 10_000,
        axes: [s, s, 0, 0, 0, 30] as [number, number, number, number, number, number],
      })),
    });
    expect(useStore.getState().gameSteeringAngle).toBeGreaterThan(5);
  });
});
