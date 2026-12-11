import * as fs from 'fs';
import * as https from 'https';
import * as path from 'path';

export const DEFAULT_GRADLE_VERSION = '8.11.1';

export type WrapperFileRelPath = 'gradle/wrapper/gradle-wrapper.jar' | 'gradlew' | 'gradlew.bat';

export interface GradleWrapperStatus {
  hasJar: boolean;
  hasProperties: boolean;
  hasUnixScript: boolean;
  hasWinScript: boolean;
  gradleVersion: string;
  needsDownload: boolean;
}

export function parseGradleVersionFromProperties(content: string): string | undefined {
  const match = content.match(/distributionUrl\s*=.*gradle-([0-9]+(?:\.[0-9]+){1,2})-(?:bin|all)\.zip/);
  return match?.[1];
}

export function buildDefaultWrapperProperties(version = DEFAULT_GRADLE_VERSION): string {
  return `distributionBase=GRADLE_USER_HOME
distributionPath=wrapper/dists
distributionUrl=https\\://services.gradle.org/distributions/gradle-${version}-bin.zip
networkTimeout=10000
validateDistributionUrl=true
zipStoreBase=GRADLE_USER_HOME
zipStorePath=wrapper/dists
`;
}

export function buildWrapperCandidateUrls(
  version: string | undefined,
  fileRelPath: WrapperFileRelPath
): string[] {
  const tags: string[] = [];
  if (version) {
    const clean = version.trim().replace(/^v/, '');
    if (clean) {
      tags.push(`v${clean}`);
      if (/^\d+\.\d+$/.test(clean)) {
        tags.push(`v${clean}.0`);
      }
    }
  }
  tags.push(`v${DEFAULT_GRADLE_VERSION}`, 'master');

  const uniqueTags = Array.from(new Set(tags));
  return uniqueTags.map((tag) => `https://raw.githubusercontent.com/gradle/gradle/${tag}/${fileRelPath}`);
}

export function isValidJarBuffer(buf: Buffer): boolean {
  return buf.length > 1024 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
}

export function checkGradleWrapperStatus(workspaceRoot: string): GradleWrapperStatus {
  const jarPath = path.join(workspaceRoot, 'gradle', 'wrapper', 'gradle-wrapper.jar');
  const propsPath = path.join(workspaceRoot, 'gradle', 'wrapper', 'gradle-wrapper.properties');
  const unixPath = path.join(workspaceRoot, 'gradlew');
  const winPath = path.join(workspaceRoot, 'gradlew.bat');

  const hasJar = fs.existsSync(jarPath) && fs.statSync(jarPath).size > 1024;
  const hasProperties = fs.existsSync(propsPath);
  const hasUnixScript = fs.existsSync(unixPath);
  const hasWinScript = fs.existsSync(winPath);

  let gradleVersion = DEFAULT_GRADLE_VERSION;
  if (hasProperties) {
    try {
      const content = fs.readFileSync(propsPath, 'utf8');
      gradleVersion = parseGradleVersionFromProperties(content) ?? DEFAULT_GRADLE_VERSION;
    } catch {
      // Keep default version
    }
  }

  const missingScript = process.platform === 'win32' ? !hasWinScript : !hasUnixScript;
  return {
    hasJar,
    hasProperties,
    hasUnixScript,
    hasWinScript,
    gradleVersion,
    needsDownload: !hasJar || missingScript,
  };
}

function downloadBuffer(url: string, redirects = 5): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    https
      .get(
        url,
        {
          headers: { 'User-Agent': 'antigravity-android-studio' },
          timeout: 20_000,
        },
        (res) => {
          if (
            res.statusCode &&
            res.statusCode >= 300 &&
            res.statusCode < 400 &&
            res.headers.location &&
            redirects > 0
          ) {
            resolve(downloadBuffer(res.headers.location, redirects - 1));
            return;
          }
          if (res.statusCode !== 200) {
            res.resume();
            reject(new Error(`HTTP ${res.statusCode} for ${url}`));
            return;
          }
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => resolve(Buffer.concat(chunks)));
        }
      )
      .on('error', reject)
      .on('timeout', function (this: { destroy: (err?: Error) => void }) {
        this.destroy(new Error(`Request timed out for ${url}`));
      });
  });
}

async function downloadFirstValid(
  urls: string[],
  validate?: (buf: Buffer) => boolean
): Promise<Buffer> {
  let lastError: Error | undefined;
  for (const url of urls) {
    try {
      const buf = await downloadBuffer(url);
      if (validate && !validate(buf)) {
        lastError = new Error(`Downloaded content from ${url} failed validation`);
        continue;
      }
      return buf;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }
  throw lastError ?? new Error('All download candidates failed');
}

export async function ensureGradleWrapper(
  workspaceRoot: string,
  options: { force?: boolean; log?: (msg: string) => void } = {}
): Promise<{ downloaded: string[]; gradleVersion: string }> {
  const log = options.log ?? (() => undefined);
  const status = checkGradleWrapperStatus(workspaceRoot);
  const wrapperDir = path.join(workspaceRoot, 'gradle', 'wrapper');
  fs.mkdirSync(wrapperDir, { recursive: true });

  const downloaded: string[] = [];

  if (!status.hasProperties) {
    const propsPath = path.join(wrapperDir, 'gradle-wrapper.properties');
    fs.writeFileSync(propsPath, buildDefaultWrapperProperties(status.gradleVersion), 'utf8');
    downloaded.push('gradle/wrapper/gradle-wrapper.properties');
    log(`Created gradle/wrapper/gradle-wrapper.properties (Gradle ${status.gradleVersion})`);
  }

  if (!status.hasJar || options.force) {
    log(`Downloading gradle-wrapper.jar (Gradle ${status.gradleVersion})...`);
    const jarBuf = await downloadFirstValid(
      buildWrapperCandidateUrls(status.gradleVersion, 'gradle/wrapper/gradle-wrapper.jar'),
      isValidJarBuffer
    );
    fs.writeFileSync(path.join(wrapperDir, 'gradle-wrapper.jar'), jarBuf);
    downloaded.push('gradle/wrapper/gradle-wrapper.jar');
    log(`Saved gradle/wrapper/gradle-wrapper.jar (${jarBuf.length} bytes)`);
  }

  if (!status.hasUnixScript || options.force) {
    const buf = await downloadFirstValid(
      buildWrapperCandidateUrls(status.gradleVersion, 'gradlew'),
      (b) => b.length > 100 && b.toString('utf8').includes('APP_HOME')
    );
    const dest = path.join(workspaceRoot, 'gradlew');
    fs.writeFileSync(dest, buf);
    if (process.platform !== 'win32') {
      fs.chmodSync(dest, 0o755);
    }
    downloaded.push('gradlew');
    log('Saved gradlew');
  }

  if (!status.hasWinScript || options.force) {
    const buf = await downloadFirstValid(
      buildWrapperCandidateUrls(status.gradleVersion, 'gradlew.bat'),
      (b) => b.length > 100 && b.toString('utf8').includes('APP_HOME')
    );
    const crlf = buf.toString('utf8').replace(/\r?\n/g, '\r\n');
    fs.writeFileSync(path.join(workspaceRoot, 'gradlew.bat'), crlf, 'utf8');
    downloaded.push('gradlew.bat');
    log('Saved gradlew.bat');
  }

  return { downloaded, gradleVersion: status.gradleVersion };
}

