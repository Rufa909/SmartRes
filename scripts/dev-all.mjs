import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));

function npmCommand(args) {
  if (process.platform === 'win32') {
    return {
      command: process.env.ComSpec || 'cmd.exe',
      args: ['/d', '/s', '/c', ['npm', ...args].join(' ')],
    };
  }
  return { command: 'npm', args };
}

const definitions = [
  { name: 'Customer API + Web + QR', args: ['run', 'dev:customer'] },
  {
    name: 'Staff API',
    args: ['--workspace', 'apps/api', 'run', 'dev:staff'],
  },
];
const services = definitions.map((definition) => {
  const command = npmCommand(definition.args);
  console.log(`Đang khởi động ${definition.name}...`);
  return {
    name: definition.name,
    process: spawn(command.command, command.args, {
      cwd: projectRoot,
      stdio: 'inherit',
    }),
  };
});

let stopping = false;
function stop(exitCode = 0) {
  if (stopping) return;
  stopping = true;
  for (const { process: child } of services) {
    if (process.platform === 'win32' && child.pid) {
      spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], {
        stdio: 'ignore',
      });
    } else if (!child.killed) {
      child.kill('SIGTERM');
    }
  }
  setTimeout(() => process.exit(exitCode), 300).unref();
}

for (const { name, process: child } of services) {
  child.on('error', (error) => {
    console.error(`Không thể khởi động ${name}: ${error.message}`);
    stop(1);
  });
  child.on('exit', (code, signal) => {
    if (!stopping) {
      console.error(
        `${name} đã dừng (${signal || `mã ${code ?? 1}`}); đang dừng các dịch vụ còn lại.`,
      );
      stop(code ?? 1);
    }
  });
}

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

console.log('\nĐang chạy toàn bộ dịch vụ Node.js. Nhấn Ctrl+C để dừng tất cả.');
