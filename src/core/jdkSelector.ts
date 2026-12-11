export interface JavaReleaseInfo {
  raw: string;
  major: number;
}

/** Parses `JAVA_VERSION="..."` from a JDK `release` metadata file. */
export function parseJavaReleaseVersion(releaseContent: string): JavaReleaseInfo | undefined {
  const m = releaseContent.match(/^\s*JAVA_VERSION\s*=\s*["']?([^"'\r\n]+)["']?/m);
  if (!m) return undefined;
  const raw = m[1].trim();
  if (!raw) return undefined;

  const parts = raw.split(/[._+-]/).filter(Boolean);
  if (parts.length === 0) return undefined;

  let majorNum = Number.parseInt(parts[0], 10);
  if (majorNum === 1 && parts.length > 1) {
    majorNum = Number.parseInt(parts[1], 10);
  }
  if (!Number.isFinite(majorNum)) return undefined;

  return { raw, major: majorNum };
}

/**
 * Returns true if the JDK version triggers crashes in fwcd/kotlin-language-server's
 * embedded `com.intellij.util.lang.JavaVersion.parse` (e.g. JDK 24+ or 5+ dot segments like `25.0.5.0.2`).
 * Standard 4-segment Temurin LTS versions such as `21.0.13.1` are fully supported.
 */
export function isJdkIncompatibleWithKls(
  rawVersion: string | undefined,
  major: number | undefined
): boolean {
  if (major !== undefined && major >= 24) return true;
  if (rawVersion && /^\d+(?:\.\d+){4,}/.test(rawVersion.trim())) return true;
  return false;
}

/**
 * Ranks JDK candidates so Android/KLS-compatible LTS JDKs (21, 17) are strongly
 * preferred over JDK 24+/EA releases or bare JRE shims.
 */
export function scoreJdkCompatibility(major: number | undefined, hasJavac: boolean): number {
  let score = 40;
  if (major === 21) {
    score = 100;
  } else if (major === 17) {
    score = 95;
  } else if (major !== undefined && major >= 18 && major <= 23) {
    score = 80;
  } else if (major === 11) {
    score = 60;
  } else if (major !== undefined && major >= 24) {
    score = 15;
  } else if (major !== undefined && major <= 10) {
    score = 10;
  }
  return hasJavac ? score + 10 : score;
}

/** Returns the official Adoptium Temurin 21 LTS binary download URL and archive type. */
export function getTemurinJdk21DownloadInfo(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch
): { url: string; archiveExt: 'zip' | 'tar.gz' } {
  const archStr = arch === 'arm64' ? 'aarch64' : 'x64';
  if (platform === 'win32') {
    return {
      url: `https://api.adoptium.net/v3/binary/latest/21/ga/windows/${archStr}/jdk/hotspot/normal/eclipse`,
      archiveExt: 'zip',
    };
  }
  if (platform === 'darwin') {
    return {
      url: `https://api.adoptium.net/v3/binary/latest/21/ga/mac/${archStr}/jdk/hotspot/normal/eclipse`,
      archiveExt: 'tar.gz',
    };
  }
  return {
    url: `https://api.adoptium.net/v3/binary/latest/21/ga/linux/${archStr}/jdk/hotspot/normal/eclipse`,
    archiveExt: 'tar.gz',
  };
}

