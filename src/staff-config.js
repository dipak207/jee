import { readFileSync } from 'node:fs';
import { roles, subjects, validSlug } from './domain.js';

function validList(values, allowed) {
  return Array.isArray(values) && values.every((value) => allowed.includes(value))
    && new Set(values).size === values.length;
}

export function readStaffFile(path, allowMissing = false) {
  let data;
  try {
    data = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    if (allowMissing && error.code === 'ENOENT') return [];
    throw error;
  }
  if (!Array.isArray(data)) throw new Error('Staff configuration must contain an array.');
  const usedIds = new Set();
  const usedHashes = new Set();
  for (const entry of data) {
    if (!entry || !validSlug(entry.id) || typeof entry.hash !== 'string' || !/^[0-9a-f]{64}$/.test(entry.hash)
      || usedIds.has(entry.id) || usedHashes.has(entry.hash)
      || !validList(entry.roles, roles) || entry.roles.length === 0 || !validList(entry.subjects, subjects)) {
      throw new Error('Staff configuration contains an invalid or duplicate entry.');
    }
    usedIds.add(entry.id);
    usedHashes.add(entry.hash);
  }
  return data;
}
