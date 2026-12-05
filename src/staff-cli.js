import { readStaffFile } from './staff-config.js';
import { newToken, tokenHash } from './access.js';
import { roles, subjects, validSlug } from './domain.js';
import { closeSync, mkdirSync, openSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const [id, roleArgument = '', subjectArgument = ''] = process.argv.slice(2);
const file = process.env.STAFF_FILE || 'data/staff.json';
const assignedRoles = roleArgument.split(',').filter(Boolean);
const assignedSubjects = subjectArgument.split(',').filter(Boolean);

try {
  if (!validSlug(id) || !assignedRoles.length || assignedRoles.some((role) => !roles.includes(role))
    || assignedSubjects.some((subject) => !subjects.includes(subject))) {
    throw new Error('Usage: npm run staff -- <id> <author|reviewer|publisher> [physics,chemistry,mathematics]');
  }
  mkdirSync(dirname(file), { recursive: true });
  const lockPath = `${file}.lock`;
  const lock = openSync(lockPath, 'wx', 0o600);
  try {
    addStaff();
  } finally {
    closeSync(lock);
    rmSync(lockPath);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

function addStaff() {
  const entries = readStaffFile(file, true);
  if (entries.some((entry) => entry.id === id)) throw new Error('This staff ID already exists.');
  const token = newToken();
  entries.push({ id, hash: tokenHash(token), roles: [...new Set(assignedRoles)], subjects: [...new Set(assignedSubjects)] });
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(temporary, JSON.stringify(entries, null, 2), { mode: 0o600, flag: 'wx' });
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
  console.log(`Copy and securely store the token for ${id}: ${token}`);
}
