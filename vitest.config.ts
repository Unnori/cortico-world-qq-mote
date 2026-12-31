import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';

const hasSiblingBotMote = existsSync(join(import.meta.dirname, '../cortico-bot-mote/index.ts'));
const crossRepoTests = [
  'tests/lite-mainchain-e2e.test.ts',
  'tests/lite-polish-s1-attachment-resume.test.ts',
  'tests/lite-rework-r5.test.ts',
  'tests/lite-webui-real-browser.test.ts',
];

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    exclude: hasSiblingBotMote ? ['node_modules/**'] : ['node_modules/**', ...crossRepoTests],
    env: { CORTICO_LANGUAGE: 'zh' },
    testTimeout: 20000,
    pool: 'forks',
  },
});
