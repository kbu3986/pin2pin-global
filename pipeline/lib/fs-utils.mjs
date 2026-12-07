import fs from 'node:fs';
import path from 'node:path';

/**
 * Recursively collects all `.json` file paths under `targetPath` (or returns
 * `[targetPath]` when `targetPath` is itself a `.json` file), sorted lexicographically.
 */
export function collectJsonFiles(targetPath) {
  if (!targetPath || !fs.existsSync(targetPath)) return [];
  const stat = fs.statSync(targetPath);
  if (stat.isFile()) {
    return targetPath.endsWith('.json') ? [targetPath] : [];
  }
  if (!stat.isDirectory()) return [];

  const results = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && entry.name.endsWith('.json')) {
        results.push(full);
      }
    }
  };
  walk(targetPath);
  return results.sort();
}
