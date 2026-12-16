/** 编译 Prism，在进程内按依赖顺序封装浏览器模块；只替换自己完整生成的 dist。 */
import { execFileSync } from 'node:child_process';
import { lstat, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, posix, resolve } from 'node:path';
import { execPath } from 'node:process';

const root = resolve(import.meta.dirname, '..');
const destination = join(root, 'dist');
const marker = '.prism-build-output';
const pkg: { name: string; files: string[] } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const outputManifest = (files: string[]) => `${pkg.name}\n${files.sort().join('\n')}\n`;

function node(...args: string[]) {
  execFileSync(execPath, args, { cwd: root, stdio: 'inherit' });
}

async function bundleClient(output: string, wallpaper: string) {
  const modules = new Map<string, string>();
  const visiting = new Set<string>();
  const localRequire = /require\(['"](\.{1,2}\/[^'"]+)['"]\)/g;
  const wallpaperMarker = /\/\/ @prism-wallpaper:start[\s\S]*?\/\/ @prism-wallpaper:end/;
  async function bundle(file: string) {
    if (modules.has(file)) return;
    if (visiting.has(file)) throw new Error(`Circular browser module: ${file}`);
    visiting.add(file);
    let source = await readFile(join(output, file), 'utf8');
    if (file === 'client.cjs') {
      if (!wallpaperMarker.test(source)) throw new Error('Wallpaper marker missing.');
      source = source.replace(wallpaperMarker, () => `const wallpaper = ${JSON.stringify(wallpaper)};`);
    }
    const relative = (path: string) => posix.join(posix.dirname(file), path);
    for (const [, path] of source.matchAll(localRequire)) {
      const dependency = relative(path);
      if (!/^(?:[\w-]+\/)*[\w-]+\.cjs$/.test(dependency)) throw new Error(`Unexpected browser dependency: ${dependency}`);
      await bundle(dependency);
    }
    source = source.replace(localRequire, (_, dep: string) => `__prismLocal[${JSON.stringify(relative(dep))}]`);
    if (/require\((?!['"]react['"]\))/.test(source) || source.includes('@prism-wallpaper')) throw new Error(`Unbundled reference: ${file}`);
    modules.set(file, source);
    visiting.delete(file);
  }
  await bundle('client.cjs');
  const bundled = [...modules].map(([file, source]) => `__prismLocal[${JSON.stringify(file)}] = (() => {
const module = { exports: {} };
const exports = module.exports;
${source}
return module.exports;
})();`).join('\n');
  await writeFile(join(output, 'client.js'), `window.__ModuleLoader__.load({
  id: ${JSON.stringify(pkg.name)},
  factory: (require) => {
    const __prismLocal = Object.create(null);
${bundled}
    const client = __prismLocal['client.cjs'];
    return { inject: client.inject, apply: client.apply };
  },
});\n`);
  return modules.size;
}

/** 清单记录子目录自身；递归前 lstat，绝不跟随 dist 里的符号链接。 */
async function contents(dir: string, prefix = ''): Promise<string[]> {
  const entries: string[] = [];
  for (const name of await readdir(dir)) {
    const file = join(dir, name), stat = await lstat(file), key = prefix + name;
    if (stat.isFile()) entries.push(key);
    else if (stat.isDirectory()) entries.push(`${key}/`, ...await contents(file, `${key}/`));
    else throw new Error(`Unexpected dist entry: ${key}`);
  }
  return entries;
}

async function publishedDirectoryExists() {
  let directory;
  try { directory = await lstat(destination); }
  catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return false;
    throw error;
  }
  if (!directory.isDirectory()) throw new Error('dist is not a regular directory.');
  const files = await contents(destination);
  if (!files.includes(marker) || await readFile(join(destination, marker), 'utf8') !== outputManifest(files.filter(file => file !== marker))) {
    throw new Error('Refusing to overwrite a dist directory containing unrecognized files.');
  }
  return true;
}

async function publish(output: string, previous: string) {
  const replace = await publishedDirectoryExists();
  if (replace) await rename(destination, previous);
  try { await rename(output, destination); }
  catch (error) {
    if (replace) await rename(previous, destination);
    throw error;
  }
}

const stage = await mkdtemp(join(root, '.prism-build-'));
const output = join(stage, 'dist');
try {
  node(resolve(root, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.build.json', '--outDir', output);
  const wallpaper = `data:image/webp;base64,${(await readFile(join(root, 'assets', 'wallpaper.webp'))).toString('base64')}`;
  const count = await bundleClient(output, wallpaper);
  const files = await contents(output);
  for (const file of pkg.files) {
    const present = file.startsWith('dist/') ? files.includes(file.slice(5)) : (await lstat(join(root, file))).isFile();
    if (!present) throw new Error(`Missing release file: ${file}`);
  }
  for (const file of files) if (/\.[cm]?js$/.test(file)) node('--check', join(output, file));
  await writeFile(join(output, marker), outputManifest(files));
  await publish(output, join(stage, 'previous-dist'));
  await rm(stage, { recursive: true });
  console.log(`Built ${pkg.name} with ${count} local modules.`);
} catch (error) {
  console.error(`Build failed; intermediate artifacts retained at ${stage}`);
  throw error;
}
