export interface EmulatorLaunchOptions {
  memoryMb?: number;
  disableSnapshots?: boolean;
  disableBootAnim?: boolean;
  coldBoot?: boolean;
  wipeData?: boolean;
  headless?: boolean;
  extraArgs?: string[];
}

export const DEFAULT_EMULATOR_MEMORY_MB = 2048;

export function clampEmulatorMemoryMb(memoryMb?: number): number {
  if (typeof memoryMb !== 'number' || !Number.isFinite(memoryMb)) {
    return DEFAULT_EMULATOR_MEMORY_MB;
  }
  return Math.max(512, Math.min(16384, Math.round(memoryMb)));
}

/** Builds optimized Android Emulator CLI flags (capped RAM, disabled snapshots, fast boot). */
export function buildEmulatorLaunchArgs(
  avdName: string,
  options: EmulatorLaunchOptions = {}
): string[] {
  const memoryMb = clampEmulatorMemoryMb(options.memoryMb);
  const args: string[] = ['-avd', avdName, '-memory', String(memoryMb)];

  if (options.disableSnapshots !== false) {
    args.push('-no-snapshot');
  } else if (options.coldBoot) {
    args.push('-no-snapshot-load');
  }

  if (options.disableBootAnim !== false) {
    args.push('-no-boot-anim');
  }
  if (options.wipeData) {
    args.push('-wipe-data');
  }
  if (options.headless) {
    args.push('-no-window');
  }

  for (const extra of options.extraArgs ?? []) {
    const trimmed = extra.trim();
    if (trimmed) args.push(trimmed);
  }

  return args;
}

function upsertIniKey(content: string, key: string, value: string): string {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const lineRegex = new RegExp(`^\\s*${escapedKey}\\s*=.*$`, 'm');
  if (lineRegex.test(content)) {
    return content.replace(lineRegex, `${key}=${value}`);
  }
  const sep = content.length === 0 || content.endsWith('\n') ? '' : eol;
  return `${content}${sep}${key}=${value}${eol}`;
}

/** Updates an AVD `config.ini` to enforce RAM limit and disable snapshot fastboot. */
export function applyOptimizedAvdConfigIni(
  iniContent: string,
  memoryMb = DEFAULT_EMULATOR_MEMORY_MB,
  disableSnapshots = true
): string {
  const clamped = clampEmulatorMemoryMb(memoryMb);
  let next = upsertIniKey(iniContent, 'hw.ramSize', String(clamped));
  if (disableSnapshots) {
    next = upsertIniKey(next, 'fastboot.forceColdBoot', 'yes');
    next = upsertIniKey(next, 'fastboot.forceChosenSnapshotBoot', 'no');
    next = upsertIniKey(next, 'fastboot.forceFastBoot', 'no');
  }
  return next;
}

