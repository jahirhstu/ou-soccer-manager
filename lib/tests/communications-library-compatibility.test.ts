import { runInNewContext } from 'node:vm';
import { createRequire } from 'node:module';
import { expect, it, vi } from 'vitest';

// Exercise the installed dependency, not the provider's mocked client.
const require = createRequire(import.meta.url);
const { Client } = require('../../apps/whatsapp-worker/node_modules/whatsapp-web.js');
function loginPage() {
  const backend = { socketState: 'UNPAIRED' };
  const window = {
    Debug: { VERSION: '2.3000.test' },
    require: (name: string) => name === 'WAWebBackendEventBus' ? { BackendEventBus: backend } : null,
  };
  const evaluate = async (fn: Function | string) => runInNewContext(
    typeof fn === 'string' ? fn : `(${fn.toString()})()`, { window },
  );
  return { backend, evaluate };
}

it('recognizes the new login page when the old socket module is absent', async () => {
  const { evaluate } = loginPage();
  const onAuthenticationNeeded = vi.fn(async () => ({ failed: true, failureEventPayload: 'fixture-stop', restart: false }));
  const client = {
    options: { authTimeoutMs: 120000, pairWithPhoneNumber: {} },
    pupPage: { waitForFunction: async (fn: Function | string) => {
      const result = await evaluate(fn);
      if (!result) throw new Error('Readiness predicate would time out');
      return { jsonValue: async () => result };
    } },
    setDeviceName: async () => {}, getWWebVersion: async () => '2.3000.test',
    authStrategy: { onAuthenticationNeeded }, emit: vi.fn(), destroy: vi.fn(async () => {}),
  };
  await Client.prototype.inject.call(client);
  expect(onAuthenticationNeeded).toHaveBeenCalledOnce();
  expect(client.destroy).toHaveBeenCalledOnce();
});

it('reads connection state through the backend event bus', async () => {
  const { backend, evaluate } = loginPage();
  const client = { pupPage: { evaluate } };
  expect(await Client.prototype.getState.call(client)).toBe('UNPAIRED');
  backend.socketState = 'CONNECTED';
  expect(await Client.prototype.getState.call(client)).toBe('CONNECTED');
});
