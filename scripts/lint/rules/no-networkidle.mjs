/**
 * scripts/lint/rules/no-networkidle.mjs — no NEW wait for a quiet network under
 * e2e/. Why, and what it cannot see: scripts/lint/networkidle-ledger.mjs.
 *
 * Matched on the AST, because specs here explain in comments why they do not
 * use it, and a comment is not a wait.
 */
import path from 'node:path';
import { ROOT } from '../wait-ledger.mjs';
import {
  NETWORKIDLE_FOUND,
  NETWORKIDLE_LEDGER_PATH,
  readNetworkidleLedger,
} from '../networkidle-ledger.mjs';

const LEDGER = readNetworkidleLedger();

/** @type {import('eslint').Rule.RuleModule} */
export const noNetworkidle = {
  meta: {
    type: 'problem',
    docs: { description: 'A test waits for the state it needs, never for a quiet network.' },
    schema: [],
    messages: {
      added:
        '`networkidle` waits for a quiet network, which is not what the test needs, and on a busy runner it may never come.\n' +
        '  · about to call spawnPatch / loadVoiceDemo → delete the wait: they wait for the app themselves.\n' +
        '  · the app must be up → wait for the hook you use next (`__patch`, `__ensureEngine`), or for the element you use next, with BOOT_MS.\n' +
        '  · a fetched file must be there → wait for what it puts on the page.\n' +
        '  This file has {{count}}; {{ledger}} allows {{allowed}}, and that number only goes down.',
    },
  },
  create(context) {
    const file = path
      .relative(ROOT, context.filename ?? context.getFilename())
      .split(path.sep)
      .join('/');
    const sites = [];
    return {
      Literal(node) {
        if (node.value === 'networkidle') sites.push(node);
      },
      TemplateElement(node) {
        if (node.value.cooked === 'networkidle') sites.push(node);
      },
      'Program:exit'() {
        if (sites.length === 0) return;
        NETWORKIDLE_FOUND.set(file, sites.length);
        const allowed = LEDGER.get(file) ?? 0;
        // Which of them is the new one cannot be told from the text, so the
        // last ones over the allowance carry the message.
        for (const node of sites.slice(allowed)) {
          context.report({
            node,
            messageId: 'added',
            data: {
              count: String(sites.length),
              allowed: String(allowed),
              ledger: NETWORKIDLE_LEDGER_PATH,
            },
          });
        }
      },
    };
  },
};
