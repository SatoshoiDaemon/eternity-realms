import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { generateThirdPartyNotices } from './generate-third-party-notices.mjs';

describe('offline third-party notice generator', () => {
  it('embeds package license text and lists optional locked dependencies', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'eternity-notices-'));
    try {
      const packageDir = path.join(root, 'node_modules', '@demo', 'with-license');
      await mkdir(packageDir, { recursive: true });
      await writeFile(
        path.join(root, 'package-lock.json'),
        JSON.stringify({
          packages: {
            '': {},
            'node_modules/@demo/with-license': { version: '1.2.0' },
            'node_modules/optional-native': { version: '2.0.0', license: 'MIT' },
            'node_modules/dev-only': { version: '3.0.0', license: 'GPL-3.0', dev: true },
          },
        }),
      );
      await writeFile(
        path.join(packageDir, 'package.json'),
        JSON.stringify({
          name: '@demo/with-license',
          version: '1.2.0',
          license: 'MIT',
          homepage: 'https://example.invalid/demo',
        }),
      );
      await writeFile(path.join(packageDir, 'LICENSE'), 'Copyright Demo\nPermission is granted.');
      const result = await generateThirdPartyNotices(root);
      const html = await readFile(result.outputPath, 'utf8');
      expect(result.packageCount).toBe(2);
      expect(html).toContain('Copyright Demo');
      expect(html).toContain('optional package not installed');
      expect(html).not.toContain('dev-only');
      expect(html).toContain('https://www.npmjs.com/package/optional-native');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('uses a declared licenseFile and escapes metadata in the generated notice', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'eternity-license-file-'));
    try {
      const packageDir = path.join(root, 'node_modules', 'unsafe<name>');
      await mkdir(packageDir, { recursive: true });
      await writeFile(
        path.join(root, 'package-lock.json'),
        JSON.stringify({
          packages: {
            'node_modules/unsafe<name>': { version: '1.0.0', license: 'BSD-2-Clause' },
          },
        }),
      );
      await writeFile(
        path.join(packageDir, 'package.json'),
        JSON.stringify({
          name: 'unsafe<name>',
          version: '1.0.0',
          license: { type: 'BSD-2-Clause' },
          licenseFile: 'NOTICE.txt',
        }),
      );
      await writeFile(path.join(packageDir, 'NOTICE.txt'), 'Custom notice');
      const result = await generateThirdPartyNotices(root);
      expect(result.html).toContain('unsafe&lt;name&gt;');
      expect(result.html).toContain('Custom notice');
      expect(result.html).toContain('BSD-2-Clause');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('fails clearly when a package lock has no package inventory', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'eternity-invalid-lock-'));
    try {
      await writeFile(path.join(root, 'package-lock.json'), JSON.stringify({ packages: [] }));
      await expect(generateThirdPartyNotices(root)).rejects.toThrow('package inventory');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('reads README licenses, rejects package path escapes and fills compact Apache archives', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'eternity-license-fallback-'));
    try {
      const packageRoot = path.join(root, 'node_modules');
      const readme = path.join(packageRoot, 'readme-license');
      const apacheFull = path.join(packageRoot, 'apache-full');
      const apacheCompact = path.join(packageRoot, 'apache-compact');
      const installedNoText = path.join(packageRoot, 'installed-no-text');
      const metadataFallbacks = path.join(packageRoot, 'metadata-fallbacks');
      const stringRepository = path.join(packageRoot, 'string-repository');
      const unavailableMetadata = path.join(packageRoot, 'unavailable-metadata');
      const unavailableVersion = path.join(packageRoot, 'unavailable-version');
      await Promise.all(
        [
          readme,
          apacheFull,
          apacheCompact,
          installedNoText,
          metadataFallbacks,
          stringRepository,
          unavailableMetadata,
          unavailableVersion,
        ].map((dir) => mkdir(dir, { recursive: true })),
      );
      await writeFile(path.join(root, 'outside.txt'), 'Escaped license must not be read.');
      await writeFile(
        path.join(root, 'package-lock.json'),
        JSON.stringify({
          packages: {
            'node_modules/readme-license': { version: '1.0.0', license: 'MIT' },
            'node_modules/apache-full': { version: '2.0.0', license: 'Apache-2.0' },
            'node_modules/apache-compact': { version: '2.0.0', license: 'Apache-2.0' },
            'node_modules/installed-no-text': { version: '3.0.0', license: 'MIT' },
            'node_modules/metadata-fallbacks': { version: '5.0.0', license: 'MIT' },
            'node_modules/string-repository': { version: '4.0.0', license: 'MIT' },
            'node_modules/unavailable-metadata': { version: '6.0.0' },
            'node_modules/unavailable-version': {},
          },
        }),
      );
      await writeFile(
        path.join(readme, 'package.json'),
        JSON.stringify({
          name: 'readme-license',
          version: '1.0.0',
          license: 'MIT',
          licenseFile: '../outside.txt',
          repository: { url: 'https://example.invalid/readme-license' },
        }),
      );
      await writeFile(
        path.join(readme, 'README.md'),
        '# Package\n\n## License\n\nREADME license terms.',
      );
      await writeFile(
        path.join(apacheFull, 'package.json'),
        JSON.stringify({ name: 'apache-full', version: '2.0.0', license: 'Apache-2.0' }),
      );
      await writeFile(
        path.join(apacheFull, 'LICENSE'),
        'Apache terms\nTERMS AND CONDITIONS\nSection one.',
      );
      await writeFile(
        path.join(apacheCompact, 'package.json'),
        JSON.stringify({ name: 'apache-compact', version: '2.0.0', license: 'Apache-2.0' }),
      );
      await writeFile(
        path.join(installedNoText, 'package.json'),
        JSON.stringify({
          name: 'installed-no-text',
          version: '3.0.0',
          license: 'MIT',
          homepage: 'https://example.invalid/installed',
        }),
      );
      await writeFile(
        path.join(metadataFallbacks, 'package.json'),
        JSON.stringify({ name: 'metadata-fallbacks' }),
      );
      await writeFile(
        path.join(stringRepository, 'package.json'),
        JSON.stringify({
          name: 'string-repository',
          version: '4.0.0',
          license: 'MIT',
          repository: 'https://example.invalid/repository.git',
        }),
      );
      await writeFile(
        path.join(unavailableMetadata, 'package.json'),
        JSON.stringify({ name: 'unavailable-metadata', version: '6.0.0' }),
      );
      await writeFile(
        path.join(unavailableVersion, 'package.json'),
        JSON.stringify({ name: 'unavailable-version' }),
      );

      const result = await generateThirdPartyNotices(root);
      expect(result.html).toContain('README license terms.');
      expect(result.html).not.toContain('Escaped license must not be read.');
      expect(result.html).toContain('apache-compact 2.0.0 · Apache-2.0</summary><pre>Apache terms');
      expect(result.html).toContain('https://example.invalid/readme-license');
      expect(result.html).toContain('https://example.invalid/installed');
      expect(result.html).toContain('metadata-fallbacks 5.0.0 · MIT');
      expect(result.html).toContain('string-repository 4.0.0 · MIT');
      expect(result.html).toContain('https://example.invalid/repository.git');
      expect(result.html).toContain('unavailable-metadata 6.0.0 · License metadata unavailable');
      expect(result.html).toContain(
        'unavailable-version version unavailable · License metadata unavailable',
      );
      expect(result.html).toContain('https://www.npmjs.com/package/metadata-fallbacks');
      expect(result.html).not.toContain('optional package not installed');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
