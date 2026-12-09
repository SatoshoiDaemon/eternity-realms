import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

function escapeHtml(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

async function readJson(filePath) {
  try {
    return JSON.parse(await readFile(filePath, 'utf8'));
  } catch {
    return null;
  }
}

async function licenseTextFor(packageDirectory, packageMetadata) {
  const configured =
    typeof packageMetadata?.licenseFile === 'string' ? [packageMetadata.licenseFile] : [];
  const candidates = [
    ...configured,
    'LICENSE',
    'LICENSE.md',
    'LICENSE.txt',
    'COPYING',
    'COPYING.txt',
  ];
  for (const candidate of candidates) {
    const resolved = path.resolve(packageDirectory, candidate);
    if (!resolved.startsWith(`${path.resolve(packageDirectory)}${path.sep}`)) continue;
    try {
      return await readFile(resolved, 'utf8');
    } catch {
      // Package managers may omit license files from compact distribution archives.
    }
  }
  try {
    const readme = await readFile(path.join(packageDirectory, 'README.md'), 'utf8');
    const licenseSection = readme.match(/(?:^|\n)#{1,6}\s+License\s*\n([\s\S]*)/i)?.[1]?.trim();
    if (licenseSection) return licenseSection;
  } catch {
    // Some compact package archives omit both standalone licenses and a README.
  }
  return '';
}

export async function generateThirdPartyNotices(rootDirectory = process.cwd()) {
  const root = path.resolve(rootDirectory);
  const lock = await readJson(path.join(root, 'package-lock.json'));
  if (!lock?.packages || typeof lock.packages !== 'object' || Array.isArray(lock.packages)) {
    throw new Error('package-lock.json has no package inventory.');
  }
  const packages = [];
  for (const [location, lockMetadata] of Object.entries(lock.packages)) {
    if (!location.startsWith('node_modules/') || lockMetadata.dev) continue;
    const packageDirectory = path.join(root, location);
    const metadata = await readJson(path.join(packageDirectory, 'package.json'));
    const declaredLicense =
      metadata?.license ?? lockMetadata.license ?? 'License metadata unavailable';
    const license =
      typeof declaredLicense === 'string' ? declaredLicense : JSON.stringify(declaredLicense);
    const name = metadata?.name ?? location.slice('node_modules/'.length);
    const version = metadata?.version ?? lockMetadata.version ?? 'version unavailable';
    const repository =
      typeof metadata?.repository === 'string'
        ? metadata.repository
        : (metadata?.repository?.url ??
          metadata?.homepage ??
          `https://www.npmjs.com/package/${name}`);
    const text = await licenseTextFor(packageDirectory, metadata);
    packages.push({ name, version, license, repository, text, installed: Boolean(metadata) });
  }
  packages.sort((left, right) => left.name.localeCompare(right.name));
  const apacheLicense = packages.find(
    (entry) => entry.license === 'Apache-2.0' && entry.text.includes('TERMS AND CONDITIONS'),
  )?.text;
  if (apacheLicense) {
    for (const entry of packages) {
      if (entry.license === 'Apache-2.0' && !entry.text.includes('TERMS AND CONDITIONS')) {
        entry.text = `${entry.text}\n\n${apacheLicense}`.trim();
      }
    }
  }
  const rows = packages
    .map((entry) => {
      const text = entry.text
        ? `<pre>${escapeHtml(entry.text)}</pre>`
        : `<p>License text is not included in this installed package archive. SPDX metadata: ${escapeHtml(entry.license)}. Source: <a href="${escapeHtml(entry.repository)}">${escapeHtml(entry.repository)}</a>${entry.installed ? '' : ' (optional package not installed for this target platform)'}.</p>`;
      return `<details><summary>${escapeHtml(entry.name)} ${escapeHtml(entry.version)} · ${escapeHtml(entry.license)}</summary>${text}<p><a href="${escapeHtml(entry.repository)}">Project source</a></p></details>`;
    })
    .join('\n');
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Third-party notices · Eternity Realms</title><style>body{max-width:72rem;margin:2rem auto;padding:0 1rem;background:#242b26;color:#f2dfb3;font:16px/1.5 system-ui}a{color:#d6ab55}details{margin:.5rem 0;border:1px solid #71805f;padding:.7rem}summary{cursor:pointer;color:#d6ab55;font-weight:700}pre{white-space:pre-wrap;overflow-wrap:anywhere;padding:.8rem;background:#202821}h1{font-family:Georgia,serif}</style><h1>Eternity Realms · Third-party notices</h1><p>Runtime dependency licenses shipped with this offline build. Project-owned code remains MIT licensed. Generated artwork and synthesized audio are produced locally from the source code; no external art or sound files are bundled by this visual foundation.</p><p>${packages.length} production dependency records from package-lock.json, including optional platform packages.</p>${rows}</html>`;
  const outputDirectory = path.join(root, 'public', 'licenses');
  await mkdir(outputDirectory, { recursive: true });
  const outputPath = path.join(outputDirectory, 'third-party.html');
  await writeFile(outputPath, html, 'utf8');
  return { outputPath, packageCount: packages.length, html };
}
