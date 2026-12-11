export type SdkCategory =
  | 'Platforms'
  | 'Build Tools'
  | 'System Images'
  | 'Platform Tools'
  | 'NDK & CMake'
  | 'Command-line Tools'
  | 'Extras';

export interface SdkPackage {
  id: string;
  version: string;
  description: string;
  installed: boolean;
  category: SdkCategory;
}

export function categorizeSdkPackage(id: string): SdkCategory {
  if (id.startsWith('platforms;')) return 'Platforms';
  if (id.startsWith('build-tools;')) return 'Build Tools';
  if (id.startsWith('system-images;')) return 'System Images';
  if (id === 'platform-tools' || id.startsWith('emulator')) return 'Platform Tools';
  if (id.startsWith('ndk;') || id.startsWith('cmake;')) return 'NDK & CMake';
  if (id.startsWith('cmdline-tools;')) return 'Command-line Tools';
  return 'Extras';
}

export function parseSdkManagerList(stdout: string): SdkPackage[] {
  const packages = new Map<string, SdkPackage>();
  let section: 'none' | 'installed' | 'available' = 'none';

  for (const raw of stdout.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (/^Installed packages:/i.test(line)) {
      section = 'installed';
      continue;
    }
    if (/^Available Packages:/i.test(line)) {
      section = 'available';
      continue;
    }
    if (/^Available Updates:/i.test(line)) {
      section = 'none';
      continue;
    }
    if (section === 'none' || line.startsWith('Path ') || line.startsWith('---')) continue;

    const cols = line.split('|').map((c) => c.trim());
    if (cols.length < 3) continue;
    const id = cols[0];
    const version = cols[1];
    const description = cols[2];
    if (!id || id === 'Path') continue;

    const existing = packages.get(id);
    const installed = section === 'installed' || existing?.installed === true;
    packages.set(id, {
      id,
      version,
      description,
      installed,
      category: categorizeSdkPackage(id),
    });
  }

  return Array.from(packages.values());
}

