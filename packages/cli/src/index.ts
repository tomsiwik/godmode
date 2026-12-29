import { run } from './run.js';

run(process.argv.slice(2)).catch((err) => {
  process.stderr.write(`${err.message || err}\n`);
  process.exit(1);
});
