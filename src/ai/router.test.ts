import { describe, expect, it } from 'vitest';
import { DEFAULT_ROUTING } from '@/contracts';
import { resolveRoute } from './router';
import { routingWith } from './testing';

const ONLINE_CLOUD_OK = { online: true, cloudAllowedForPrivate: true };

describe('resolveRoute', () => {
  it('default: hybrid first, then the interactive chain', () => {
    expect(resolveRoute('classifyUtterance', DEFAULT_ROUTING, ONLINE_CLOUD_OK)).toEqual({
      device: 'prefer', cloudModels: DEFAULT_ROUTING.cloudModelChain, order: 'device-first',
      deviceTimeoutMs: DEFAULT_ROUTING.onDeviceTimeoutMs, cloudTimeoutMs: DEFAULT_ROUTING.cloudTimeoutMs, clamped: false, cloudOnly: false,
    });
  });

  it('offline removes the cloud leg and asks the device alone', () => {
    const route = resolveRoute('classifyUtterance', DEFAULT_ROUTING, { online: false, cloudAllowedForPrivate: true });
    expect(route).toMatchObject({ device: 'only', cloudModels: [], clamped: false });
  });

  it('maps each Remote Config mode', () => {
    const route = (mode: 'ONLY_ON_DEVICE' | 'ONLY_IN_CLOUD' | 'PREFER_IN_CLOUD') =>
      resolveRoute('howToSay', routingWith({}, { howToSay: mode }), ONLINE_CLOUD_OK);
    expect(route('ONLY_ON_DEVICE')).toMatchObject({ device: 'only', cloudModels: [] });
    expect(route('ONLY_IN_CLOUD')).toMatchObject({ device: 'none', cloudModels: DEFAULT_ROUTING.cloudModelChain });
    expect(route('PREFER_IN_CLOUD')).toMatchObject({ device: 'only', order: 'cloud-first', cloudModels: DEFAULT_ROUTING.cloudModelChain });
  });

  it('forceCloud skips the device when the cloud is allowed', () => {
    expect(resolveRoute('howToSay', DEFAULT_ROUTING, ONLINE_CLOUD_OK, { forceCloud: true })).toMatchObject({ device: 'none', cloudModels: DEFAULT_ROUTING.cloudModelChain });
    expect(resolveRoute('howToSay', DEFAULT_ROUTING, { online: false, cloudAllowedForPrivate: true }, { forceCloud: true })).toMatchObject({ device: 'none', cloudModels: [] });
  });

  it('picks the chain and timeout by task', () => {
    expect(resolveRoute('reviewCode', DEFAULT_ROUTING, ONLINE_CLOUD_OK)).toMatchObject({
      device: 'none', cloudOnly: true, cloudModels: DEFAULT_ROUTING.cloudModelChain, cloudTimeoutMs: DEFAULT_ROUTING.cloudTimeoutMs,
    });
    for (const task of ['finalReport', 'generateProblem'] as const) {
      expect(resolveRoute(task, DEFAULT_ROUTING, ONLINE_CLOUD_OK)).toMatchObject({
        cloudModels: DEFAULT_ROUTING.strongModelChain, cloudTimeoutMs: DEFAULT_ROUTING.strongTimeoutMs,
      });
    }
    expect(resolveRoute('speak', DEFAULT_ROUTING, ONLINE_CLOUD_OK).cloudModels).toEqual([DEFAULT_ROUTING.ttsModel]);
  });

  it('a missing task entry, a bad timeout or a messy chain from Remote Config does not break routing', () => {
    const broken = routingWith({ onDeviceTimeoutMs: Number.NaN, cloudTimeoutMs: -5, cloudModelChain: ['a', ' a ', '', 'b'] });
    delete (broken.tasks as Partial<typeof broken.tasks>).pickHint;
    expect(resolveRoute('pickHint', broken, ONLINE_CLOUD_OK)).toMatchObject({
      device: 'prefer', cloudModels: ['a', 'b'],
      deviceTimeoutMs: DEFAULT_ROUTING.onDeviceTimeoutMs, cloudTimeoutMs: DEFAULT_ROUTING.cloudTimeoutMs,
    });
  });
});
