import { getSeedHelpText, parseSeedCliArgs, seedDatabase } from './seed-core.js';

async function main() {
  const cli = parseSeedCliArgs(process.argv.slice(2), process.env);
  if (cli.help) {
    process.stdout.write(`${getSeedHelpText()}\n`);
    return;
  }
  await seedDatabase({ cli });
}

main().catch((err) => {
  console.error('Seed failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
