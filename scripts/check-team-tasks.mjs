import { readFileSync } from 'node:fs';

const file = readFileSync('openspec/TASKS.md', 'utf8');
const entries = [...file.matchAll(/^\|\s*([MNPSA]\d{2})\s*\|\s*([^|]+)\|\s*([^|]+)\|/gm)];
const ids = entries.map((entry) => entry[1]);
if (!entries.length || new Set(ids).size !== ids.length) {
  throw new Error('Task IDs are missing or duplicated');
}
const allowed = new Set(['Матвей', 'Никита', 'Полина', 'Соня', 'Андрей']);
for (const [, id, rawOwner, dependencies] of entries) {
  if (!allowed.has(rawOwner.trim())) throw new Error(`Unknown owner for ${id}`);
  for (const dependency of dependencies.match(/\b[MNPSA]\d{2}\b/g) ?? []) {
    if (!ids.includes(dependency) || dependency === id) throw new Error(`Invalid dependency ${dependency} for ${id}`);
  }
}
console.log(`Validated ${ids.length} tasks and their dependency references`);
