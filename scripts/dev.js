import { spawn } from 'node:child_process';

const commands = [
  ['src/main.js', ...process.argv.slice(2)],
  ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1']
];
const children = commands.map((args) => spawn(process.execPath, args, { stdio: 'inherit' }));
function stop() {
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, stop);
for (const child of children) {
  child.once('exit', (code) => {
    if (code) process.exitCode = code;
    stop();
  });
}
