import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  basename, formatBps, formatBytes, formatDuration, formatPercent, formatUptime,
  initials, relativeTime, shortPath, statusTone, titleCase, truncate,
} from './format';

afterEach(() => vi.useRealTimers());

describe('formatBytes', () => {
  it('formats binary units and guards invalid input', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(-5)).toBe('0 B');
    expect(formatBytes(Number.NaN)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(1024 ** 3)).toBe('1.0 GB');
    expect(formatBps(2048)).toBe('2.0 KB/s');
  });
});

describe('relativeTime', () => {
  it('describes recent and older timestamps', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-01T12:00:00Z'));
    expect(relativeTime(null)).toBe('never');
    expect(relativeTime('not-a-date')).toBe('unknown');
    expect(relativeTime('2026-06-01T11:59:50Z')).toBe('just now');
    expect(relativeTime('2026-06-01T11:45:00Z')).toBe('15m ago');
    expect(relativeTime('2026-06-01T09:00:00Z')).toBe('3h ago');
    expect(relativeTime('2026-05-28T12:00:00Z')).toBe('4d ago');
    expect(relativeTime('2026-03-01T12:00:00Z')).toBe('3mo ago');
    expect(relativeTime('2024-06-01T12:00:00Z')).toBe('2y ago');
  });
});

describe('path and text helpers', () => {
  it('shortens long Windows paths while keeping the tail', () => {
    const path = 'C:\\Users\\Acer\\Documents\\Projects\\TagOS Studio';
    expect(shortPath(path, 20)).toBe('…\\Projects\\TagOS Studio');
    expect(shortPath('C:\\dev', 80)).toBe('C:\\dev');
    expect(basename(path)).toBe('TagOS Studio');
    expect(basename('C:\\Users\\Acer\\')).toBe('Acer');
  });

  it('formats labels and truncates safely', () => {
    expect(titleCase('openai-compatible')).toBe('Openai Compatible');
    expect(titleCase('release_prep')).toBe('Release Prep');
    expect(initials('TagOS Studio')).toBe('TS');
    expect(truncate('abcdef', 4)).toBe('abc…');
    expect(truncate('abc', 10)).toBe('abc');
    expect(formatPercent(42.6)).toBe('43%');
  });
});

describe('duration and uptime', () => {
  it('formats machine uptime at useful resolutions', () => {
    expect(formatUptime(0)).toBe('—');
    expect(formatUptime(90)).toBe('1m');
    expect(formatUptime(3660)).toBe('1h 1m');
    expect(formatUptime(90000)).toBe('1d 1h');
    expect(formatDuration(250)).toBe('250 ms');
    expect(formatDuration(1500)).toBe('1.5 s');
    expect(formatDuration(65000)).toBe('1m 5s');
  });

  it('maps statuses to visual tones', () => {
    expect(statusTone('active')).toBe('success');
    expect(statusTone('FAILED')).toBe('danger');
    expect(statusTone('draft')).toBe('warn');
    expect(statusTone('archived')).toBe('neutral');
    expect(statusTone('running')).toBe('success');
    expect(statusTone('custom')).toBe('accent');
  });
});
